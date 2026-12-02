import base64
import io
import json
import unittest
from unittest.mock import Mock, patch
from urllib.error import URLError

import server


PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7ZSEsAAAAASUVORK5CYII="
CREATURE = {"description": "一只用尾巴卷起树叶的小狐狸", "preset": "grove"}


def request(method, path, data=None, endpoint="", content_type="application/json"):
    """Run one HTTP request through the handler using memory-backed streams."""
    body = b"" if data is None else json.dumps(data).encode()
    head = (
        f"{method} {path} HTTP/1.0\r\n"
        f"Content-Type: {content_type}\r\nContent-Length: {len(body)}\r\n\r\n"
    )
    connection = Mock()
    connection.makefile.return_value = io.BytesIO(head.encode() + body)
    response = bytearray()
    connection.sendall.side_effect = response.extend
    with patch.object(server.Handler, "log_message"):
        server.Handler(connection, ("127.0.0.1", 10000), Mock(), endpoint=endpoint)
    headers, payload = response.split(b"\r\n\r\n", 1)
    return int(headers.split()[1]), json.loads(payload)


class ServerTests(unittest.TestCase):
    def test_status_exposes_config_and_available_presets(self):
        code, data = request("GET", "/api/status")
        self.assertEqual(code, 200)
        self.assertFalse(data["generationConfigured"])
        self.assertEqual({p["id"] for p in data["presets"]}, {"grove", "crag", "tide"})
        self.assertTrue(request("GET", "/api/status", endpoint="http://localhost:7860")[1]["generationConfigured"])

    def test_missing_backend_offers_builtin_art(self):
        code, data = request("POST", "/api/generate", CREATURE)
        self.assertEqual(code, 503)
        self.assertIn("内置", data["error"])

    def test_validates_input_before_calling_backend(self):
        for data in [None, [], {}, {**CREATURE, "description": "   "},
                     {**CREATURE, "description": "字" * 501}, {**CREATURE, "preset": []},
                     {**CREATURE, "preset": "missing"}]:
            with self.subTest(data=data):
                self.assertIn(request("POST", "/api/generate", data)[0], [400, 413])
        self.assertEqual(request("POST", "/api/generate", CREATURE, content_type="text/plain")[0], 415)

    @patch("server.urlopen")
    def test_generation_uses_actual_provider_contract(self, open_mock):
        open_mock.return_value = io.BytesIO(json.dumps({"images": [PIXEL]}).encode())
        code, result = request("POST", "/api/generate", CREATURE, endpoint="http://localhost:7860")
        self.assertEqual(code, 200)
        self.assertEqual(result["image"], f"data:image/png;base64,{PIXEL}")
        req = open_mock.call_args.args[0]
        self.assertEqual(req.get_method(), "POST")
        self.assertEqual(req.full_url, "http://localhost:7860/sdapi/v1/txt2img")
        payload = json.loads(req.data)
        self.assertIn(CREATURE["description"], payload["prompt"])
        self.assertIn(server.PRESETS["grove"][1], payload["prompt"])
        self.assertEqual(payload["batch_size"], 1)

    @patch("server.urlopen")
    def test_provider_errors_and_invalid_image_are_reported(self, open_mock):
        endpoint = "http://127.0.0.1:7860"
        open_mock.side_effect = URLError("offline")
        self.assertEqual(request("POST", "/api/generate", CREATURE, endpoint)[0], 503)
        open_mock.side_effect = None
        for body in [b"not json", b'{"images":[]}', b'{"images":["???"]}',
                     json.dumps({"images": [base64.b64encode(b"text").decode()]}).encode()]:
            with self.subTest(body=body):
                open_mock.return_value = io.BytesIO(body)
                self.assertEqual(request("POST", "/api/generate", CREATURE, endpoint)[0], 502)

    def test_endpoint_normalization(self):
        self.assertEqual(server.local_endpoint(" "), "")
        for url in ["http://localhost:7860", "http://[::1]:7860/sd", "http://127.0.0.1:7860"]:
            self.assertEqual(server.local_endpoint(url + "/"), url)
        for value in ["http://example.com", "http://localhost:not-a-port", "file:///tmp/backend"]:
            with self.assertRaises(ValueError):
                server.local_endpoint(value)


if __name__ == "__main__":
    unittest.main()
