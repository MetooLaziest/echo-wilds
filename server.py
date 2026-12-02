"""Serve Echo Wilds and connect its creature creator to a local WebUI instance."""

import argparse
import base64
import binascii
import json
import os
from functools import partial
from http.client import HTTPException
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


WEB_ROOT = Path(__file__).resolve().parent / "web"
MAX_REQUEST = 8192
MAX_RESPONSE = 6 * 1024 * 1024
PRESETS = {
    "grove": ("林地", "woodland creature, fern greens, dappled forest light, leafy details"),
    "crag": ("岩岭", "mountain creature, slate and ochre palette, rugged mineral details"),
    "tide": ("潮汐", "shoreline creature, lagoon blues, pearlescent details, soft sea light"),
}


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def local_endpoint(value):
    if not value.strip():
        return ""
    value = value.strip().rstrip("/")
    parts = urlsplit(value)
    if (parts.scheme not in {"http", "https"}
            or parts.hostname not in {"localhost", "127.0.0.1", "::1"}
            or parts.username is not None or parts.password is not None
            or parts.query or parts.fragment):
        raise ValueError("ECHO_DIFFUSION_URL 需要使用本机 HTTP 或 HTTPS 地址")
    # Accessing the parsed port catches mistyped values before serving requests.
    _ = parts.port
    return value


def make_generation_request(data):
    if not isinstance(data, dict):
        raise ApiError(400, "请提交描述和画风预设。")
    description = data.get("description")
    if not isinstance(description, str) or not 1 <= len(description.strip()) <= 500:
        raise ApiError(400, "怪兽描述需为 1 至 500 个字符。")
    preset = data.get("preset")
    if not isinstance(preset, str) or preset not in PRESETS:
        raise ApiError(400, "请选择一种已有的画风预设。")
    return {
        "prompt": (
            f"{description.strip()}, {PRESETS[preset][1]}, original fantasy companion, "
            "single creature, full body, centered composition, expressive eyes, "
            "hand-painted naturalist field guide illustration, clean silhouette"
        ),
        "negative_prompt": "text, watermark, logo, signature, cropped, multiple creatures",
        "steps": 20,
        "width": 512,
        "height": 512,
        "batch_size": 1,
        "n_iter": 1,
    }


def extract_image(raw):
    try:
        images = json.loads(raw)["images"]
        if not isinstance(images, list) or not images or not isinstance(images[0], str):
            raise ValueError
        encoded = images[0]
        decoded = base64.b64decode(encoded, validate=True)
        if decoded.startswith(b"\x89PNG\r\n\x1a\n"):
            media_type = "image/png"
        elif decoded.startswith(b"\xff\xd8\xff"):
            media_type = "image/jpeg"
        elif decoded.startswith(b"RIFF") and decoded[8:12] == b"WEBP":
            media_type = "image/webp"
        else:
            raise ValueError
    except (ValueError, TypeError, KeyError, binascii.Error) as exc:
        raise ApiError(502, "绘图服务未返回可用的 PNG、JPEG 或 WebP 图像。") from exc
    return f"data:{media_type};base64,{encoded}"


def generate_image(endpoint, data):
    payload = make_generation_request(data)
    if not endpoint:
        raise ApiError(503, "本机文生图尚未配置。可使用内置怪兽立绘，或启动本地绘图服务。")
    request = Request(
        f"{endpoint}/sdapi/v1/txt2img",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urlopen(request, timeout=180) as response:
            raw = response.read(MAX_RESPONSE + 1)
    except (URLError, OSError, HTTPException) as exc:
        raise ApiError(503, "本机绘图服务未能完成生成。请检查 WebUI 的 --api 设置，或选择内置立绘。") from exc
    if len(raw) > MAX_RESPONSE:
        raise ApiError(502, "绘图结果过大，请检查服务端图像设置。")
    return extract_image(raw)


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript"}

    def __init__(self, *args, endpoint="", **kwargs):
        self.endpoint = endpoint
        super().__init__(*args, directory=str(WEB_ROOT), **kwargs)

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.partition("?")[0] == "/api/status":
            self.send_json(200, {
                "generationConfigured": bool(self.endpoint),
                "presets": [{"id": key, "name": value[0]} for key, value in PRESETS.items()],
            })
        else:
            super().do_GET()

    def read_json(self):
        if self.headers.get_content_type() != "application/json":
            raise ApiError(415, "请求格式需为 application/json。")
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            raise ApiError(411, "缺少有效的请求长度。") from None
        if not 0 < length <= MAX_REQUEST:
            raise ApiError(413, "请求为空或过大。")
        try:
            return json.loads(self.rfile.read(length))
        except (ValueError, RecursionError):
            raise ApiError(400, "无法读取 JSON 请求。") from None

    def do_POST(self):
        if self.path.partition("?")[0] != "/api/generate":
            self.send_json(404, {"error": "接口不存在。"})
            return
        try:
            image = generate_image(self.endpoint, self.read_json())
        except ApiError as exc:
            self.send_json(exc.status, {"error": str(exc)})
            return
        self.send_json(200, {"image": image})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    try:
        endpoint = local_endpoint(os.environ.get("ECHO_DIFFUSION_URL", ""))
    except ValueError as exc:
        parser.error(str(exc))
    handler = partial(Handler, endpoint=endpoint)
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as httpd:
        print(f"Echo Wilds · http://127.0.0.1:{httpd.server_port}", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
