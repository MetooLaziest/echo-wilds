"""Serve Echo Wilds and connect its creature creator to a local WebUI instance."""

import argparse
import base64
import binascii
import json
import os
import secrets
import threading
import time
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
MAX_CHEST_REQUEST = 800 * 1024
PRESETS = {
    "grove": ("林地", "woodland creature, fern greens, dappled forest light, leafy details"),
    "crag": ("岩岭", "mountain creature, slate and ochre palette, rugged mineral details"),
    "tide": ("潮汐", "shoreline creature, lagoon blues, pearlescent details, soft sea light"),
}


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def image_type(decoded):
    if decoded.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if decoded.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if decoded.startswith(b"RIFF") and decoded[8:12] == b"WEBP":
        return "image/webp"
    return None


def valid_portrait(image):
    if not isinstance(image, str) or len(image) > 360000:
        return False
    header, _, encoded = image.partition(",")
    try:
        media_type = image_type(base64.b64decode(encoded, validate=True))
    except (ValueError, binascii.Error):
        return False
    return media_type is not None and header == f"data:{media_type};base64"


def small_integer(value):
    return type(value) is int and 0 <= value <= 2**53 - 1


def valid_fighter(fighter):
    required = {"name", "preset", "hp", "maxHp"}
    if not isinstance(fighter, dict) or not required <= fighter.keys() <= required | {"image"}:
        return False
    return (isinstance(fighter["name"], str) and 1 <= len(fighter["name"]) <= 32
            and isinstance(fighter["preset"], str) and fighter["preset"] in PRESETS
            and small_integer(fighter["hp"]) and small_integer(fighter["maxHp"])
            and 0 < fighter["maxHp"] and fighter["hp"] <= fighter["maxHp"]
            and ("image" not in fighter or valid_portrait(fighter["image"])))


def valid_chest_state(state):
    if state is None:
        return True
    required = {"player", "enemy", "turn", "status", "kind", "message"}
    if not isinstance(state, dict) or not required <= state.keys() <= required | {"lastAction", "playerSkills", "realtime"}:
        return False
    if "realtime" in state and type(state["realtime"]) is not bool:
        return False
    skills = ("tackle", "bramble", "tumble", "ripple", "brace", "gust", "chime")
    if "playerSkills" in state:
        known = state["playerSkills"]
        if not isinstance(known, list) or not 1 <= len(known) <= len(skills) or any(id_ not in skills for id_ in known):
            return False
    move = state.get("lastAction")
    if move is not None:
        if not isinstance(move, dict) or move.keys() != {"skillId", "enemySkillId", "action", "matched", "evaded", "damage", "enemyDamage"}:
            return False
        kind = move["action"]
        if (kind not in ("skill", "dodge", "escape")
                or (move["skillId"] not in skills if kind == "skill" else move["skillId"] != kind)
                or move["enemySkillId"] not in (*skills, None)
                or type(move["matched"]) is not bool or type(move["evaded"]) is not bool
                or not small_integer(move["damage"]) or not small_integer(move["enemyDamage"])):
            return False
    return (valid_fighter(state["player"]) and valid_fighter(state["enemy"])
            and small_integer(state["turn"]) and state["status"] in ("active", "won", "lost", "escaped")
            and state["kind"] in ("wild", "spar") and isinstance(state["message"], str)
            and len(state["message"]) <= 1000)


class ChestRelay:
    """One browser publishes a battle snapshot. Viewers can only read that snapshot."""

    def __init__(self):
        self.lock = threading.Lock()
        self.token = None
        self.state = None
        self.sequence = -1
        self.revision = 0
        self.last_seen = 0

    def snapshot(self):
        with self.lock:
            return {
                "revision": self.revision, "state": self.state,
                "stale": self.token is not None and time.monotonic() - self.last_seen > 18,
            }

    def update(self, action, data):
        if not isinstance(data, dict):
            raise ApiError(400, "请提交有效的胸屏请求。")
        with self.lock:
            if action == "session":
                if data:
                    raise ApiError(400, "新会话的请求体应为空对象。")
                self.token = secrets.token_urlsafe(24)
                self.sequence = -1
                self.state = None
                self.last_seen = time.monotonic()
                self.revision += 1
                return {"token": self.token}
            if self.token is None or data.get("token") != self.token:
                raise ApiError(409, "胸屏会话已结束或已由其他窗口接管。")
            if action == "stop":
                if data.keys() != {"token"}:
                    raise ApiError(400, "停止请求只需提供会话令牌。")
                self.state = self.token = None
                self.revision += 1
            else:
                fields = {"sequence", "token"}
                seq = data.get("sequence")
                if data.keys() not in (fields, fields | {"state"}) or not small_integer(seq):
                    raise ApiError(400, "请提交有效的回合快照或心跳。")
                if "state" in data:
                    if seq <= self.sequence:
                        raise ApiError(409, "该回合快照已过期。")
                    if not valid_chest_state(data["state"]):
                        raise ApiError(400, "胸屏快照包含无效的战斗信息。")
                    self.state = data["state"]
                    self.sequence = seq
                    self.revision += 1
                elif seq != self.sequence:
                    raise ApiError(409, "心跳与当前快照序号不符。")
                self.last_seen = time.monotonic()
            return {"ok": True}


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
        media_type = image_type(decoded)
        if media_type is None:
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

    def __init__(self, *args, endpoint="", relay=None, **kwargs):
        self.endpoint = endpoint
        self.relay = relay
        super().__init__(*args, directory=str(WEB_ROOT), **kwargs)

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.partition("?")[0]
        if path == "/api/chest/state":
            self.send_json(200, self.relay.snapshot())
        elif path == "/api/status":
            self.send_json(200, {
                "generationConfigured": bool(self.endpoint),
                "creationOpen": False,
                "presets": [{"id": key, "name": value[0]} for key, value in PRESETS.items()],
            })
        else:
            super().do_GET()

    def read_json(self, limit=MAX_REQUEST):
        if self.headers.get_content_type() != "application/json":
            raise ApiError(415, "请求格式需为 application/json。")
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            raise ApiError(411, "缺少有效的请求长度。") from None
        if not 0 < length <= limit:
            raise ApiError(413, "请求为空或过大。")
        try:
            return json.loads(self.rfile.read(length))
        except (ValueError, RecursionError):
            raise ApiError(400, "无法读取 JSON 请求。") from None

    def check_publisher_origin(self):
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        try:
            target = urlsplit(f"http://{host}")
            local = (target.hostname in {"127.0.0.1", "localhost", "::1"}
                     and not target.username and not target.password
                     and not target.path and not target.query and not target.fragment)
            _ = target.port
        except ValueError:
            local = False
        if not local or (origin is not None and origin != f"http://{host}"):
            raise ApiError(403, "请从本机游戏页面启动胸屏测试。")

    def do_POST(self):
        path = self.path.partition("?")[0]
        try:
            if path == "/api/generate":
                raise ApiError(403, "创造新怪兽暂未开放。")
            elif path in ("/api/chest/session", "/api/chest/state", "/api/chest/stop"):
                self.check_publisher_origin()
                data = self.read_json(MAX_CHEST_REQUEST if path.endswith("/state") else MAX_REQUEST)
                result = self.relay.update(path.rsplit("/", 1)[1], data)
            else:
                raise ApiError(404, "接口不存在。")
        except ApiError as exc:
            self.send_json(exc.status, {"error": str(exc)})
            return
        self.send_json(200, result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    try:
        endpoint = local_endpoint(os.environ.get("ECHO_DIFFUSION_URL", ""))
    except ValueError as exc:
        parser.error(str(exc))
    handler = partial(Handler, endpoint=endpoint, relay=ChestRelay())
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as httpd:
        print(f"Echo Wilds · http://127.0.0.1:{httpd.server_port}", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
