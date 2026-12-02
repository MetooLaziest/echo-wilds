import base64
import io
import json
import unittest
from unittest.mock import Mock, patch
from urllib.error import URLError

import server


PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7ZSEsAAAAASUVORK5CYII="
CREATURE = {"description": "一只用尾巴卷起树叶的小狐狸", "preset": "grove"}


def request(method, path, data=None, endpoint="", content_type="application/json",
            relay=None, host="127.0.0.1:8765", origin=None):
    """Run one HTTP request through the handler using memory-backed streams."""
    body = b"" if data is None else json.dumps(data).encode()
    origin_header = "" if origin is None else f"Origin: {origin}\r\n"
    head = (
        f"{method} {path} HTTP/1.0\r\n"
        f"Host: {host}\r\n{origin_header}"
        f"Content-Type: {content_type}\r\nContent-Length: {len(body)}\r\n\r\n"
    )
    connection = Mock()
    connection.makefile.return_value = io.BytesIO(head.encode() + body)
    response = bytearray()
    connection.sendall.side_effect = response.extend
    with patch.object(server.Handler, "log_message"):
        server.Handler(connection, ("127.0.0.1", 10000), Mock(), endpoint=endpoint, relay=relay)
    headers, payload = response.split(b"\r\n\r\n", 1)
    return int(headers.split()[1]), json.loads(payload)


class ServerTests(unittest.TestCase):
    def test_status_exposes_config_and_available_presets(self):
        code, data = request("GET", "/api/status")
        self.assertEqual(code, 200)
        self.assertFalse(data["generationConfigured"])
        self.assertEqual({p["id"] for p in data["presets"]}, {"grove", "crag", "tide"})
        self.assertTrue(request("GET", "/api/status", endpoint="http://localhost:7860")[1]["generationConfigured"])

    @patch("server.urlopen")
    def test_creation_is_closed_even_with_a_model_configured(self, open_mock):
        for endpoint in ("", "http://localhost:7860"):
            code, data = request("POST", "/api/generate", CREATURE, endpoint)
            self.assertEqual(code, 403)
            self.assertIn("暂未开放", data["error"])
        open_mock.assert_not_called()

    def test_adapter_validates_description_and_preset(self):
        for data in [None, [], {}, {**CREATURE, "description": "   "},
                     {**CREATURE, "description": "字" * 501}, {**CREATURE, "preset": []},
                     {**CREATURE, "preset": "missing"}]:
            with self.subTest(data=data), self.assertRaises(server.ApiError):
                server.make_generation_request(data)

    @patch("server.urlopen")
    def test_generation_uses_actual_provider_contract(self, open_mock):
        open_mock.return_value = io.BytesIO(json.dumps({"images": [PIXEL]}).encode())
        image = server.generate_image("http://localhost:7860", CREATURE)
        self.assertEqual(image, f"data:image/png;base64,{PIXEL}")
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
        with self.assertRaises(server.ApiError) as failure:
            server.generate_image(endpoint, CREATURE)
        self.assertEqual(failure.exception.status, 503)
        open_mock.side_effect = None
        for body in [b"not json", b'{"images":[]}', b'{"images":["???"]}',
                     json.dumps({"images": [base64.b64encode(b"text").decode()]}).encode()]:
            with self.subTest(body=body):
                open_mock.return_value = io.BytesIO(body)
                with self.assertRaises(server.ApiError) as failure:
                    server.generate_image(endpoint, CREATURE)
                self.assertEqual(failure.exception.status, 502)

    def test_endpoint_normalization(self):
        self.assertEqual(server.local_endpoint(" "), "")
        for url in ["http://localhost:7860", "http://[::1]:7860/sd", "http://127.0.0.1:7860"]:
            self.assertEqual(server.local_endpoint(url + "/"), url)
        for value in ["http://example.com", "http://localhost:not-a-port", "file:///tmp/backend"]:
            with self.assertRaises(ValueError):
                server.local_endpoint(value)


class ChestTests(unittest.TestCase):
    def setUp(self):
        self.relay = server.ChestRelay()
        self.state = {
            "player": {"name": "伙伴", "preset": "grove", "hp": 56, "maxHp": 100},
            "enemy": {"name": "野生", "preset": "tide", "hp": 30, "maxHp": 78},
            "turn": 2, "message": "潮纹拍击", "status": "active", "kind": "wild",
        }

    def post(self, action, data, **kwargs):
        return request("POST", "/api/chest/" + action, data, relay=self.relay, **kwargs)

    def snapshot(self):
        code, value = request("GET", "/api/chest/state", relay=self.relay)
        self.assertEqual(code, 200)
        self.assertNotIn("token", value)
        return value

    def session(self):
        code, payload = self.post("session", {}, origin="http://127.0.0.1:8765")
        self.assertEqual(code, 200)
        return payload["token"]

    def test_session_replacement_and_out_of_order_commands(self):
        self.assertEqual(self.snapshot(), {"revision": 0, "state": None, "stale": False})
        first = self.session()
        update = {"token": first, "sequence": 1, "state": self.state}
        self.assertEqual(self.post("state", update)[0], 200)
        published = self.snapshot()
        self.assertEqual(published["state"], self.state)
        self.assertEqual(self.post("state", update)[0], 409)
        self.assertEqual(self.post("state", {**update, "sequence": 0, "state": None})[0], 409)
        self.assertEqual(self.snapshot(), published)
        second = self.session()
        self.assertNotEqual(first, second)
        self.assertIsNone(self.snapshot()["state"])
        self.assertEqual(self.post("stop", {"token": first})[0], 409)
        self.assertEqual(self.post("state", {**update, "sequence": 3})[0], 409)
        self.assertEqual(self.post("state", {**update, "token": second, "sequence": 0})[0], 200)
        self.assertEqual(self.post("stop", {"token": second})[0], 200)
        self.assertIsNone(self.snapshot()["state"])

    @patch("server.time.monotonic")
    def test_heartbeat_can_reconnect_without_replacing_picture(self, clock):
        clock.return_value = 1.0
        token = self.session()
        self.post("state", {"token": token, "sequence": 21, "state": self.state})
        revision = self.snapshot()["revision"]
        clock.return_value = 20
        self.assertTrue(self.snapshot()["stale"])
        self.assertEqual(self.post("state", {"token": token, "sequence": 20})[0], 409)
        self.assertTrue(self.snapshot()["stale"])
        self.assertEqual(self.post("state", {"token": token, "sequence": 21})[0], 200)
        self.assertEqual(self.snapshot(), {"revision": revision, "state": self.state, "stale": False})
        self.assertEqual(self.post("state", {"token": token, "sequence": 22, "state": None})[0], 200)
        self.assertIsNone(self.snapshot()["state"])

    def test_readonly_projection_and_image_validation(self):
        token = self.session()
        state = self.state
        payload = {"token": token, "sequence": 0, "state": state}
        for key, value in [
            ("training", {}), ("player", {**state["player"], "samples": []}),
            ("player", {**state["player"], "hp": True}),
            ("enemy", {**state["enemy"], "image": "http://example.com/portrait"}),
            ("enemy", {**state["enemy"], "image": "data:image/png;base64,YWJj"}),
            ("kind", "other"), ("turn", -3),
        ]:
            with self.subTest(key=key, value=value):
                self.assertEqual(self.post("state", {**payload, "state": {**state, key: value}})[0], 400)
        state["player"]["image"] = f"data:image/png;base64,{PIXEL}"
        self.assertEqual(self.post("state", payload)[0], 200)
        self.assertEqual(self.snapshot()["state"], state)

    def test_motion_and_skills_roundtrip_including_escape(self):
        move = {"skillId": "escape", "enemySkillId": None, "matched": True, "evaded": False,
                "damage": 0, "enemyDamage": 0, "action": "escape"}
        state = {**self.state, "lastAction": move, "playerSkills": ["tackle"], "status": "escaped"}
        token = self.session()
        self.assertEqual(self.post("state", {"token": token, "sequence": 1, "state": state})[0], 200)
        self.assertEqual(self.snapshot()["state"], state)
        for changes in [{"enemySkillId": "unknown"}, {"evaded": 1}, {"action": []}, {"damage": -1}]:
            bad = {**state, "lastAction": {**move, **changes}}
            self.assertEqual(self.post("state", {"token": token, "sequence": 2, "state": bad})[0], 400)
        self.assertFalse(server.valid_chest_state({**state, "playerSkills": ["unknown"]}))

    def test_only_loopback_clients_can_start_sessions(self):
        for kwargs in [
            {"host": "remote.example"},
            {"origin": "https://remote.example"},
            {"origin": "http://127.0.0.1:8764"},
            {"origin": "null"},
        ]:
            with self.subTest(kwargs=kwargs):
                self.assertEqual(self.post("session", {}, **kwargs)[0], 403)
        self.assertEqual(self.post("session", {}, content_type="text/plain")[0], 415)
        self.assertEqual(self.post("state", {"token": "x" * server.MAX_CHEST_REQUEST})[0], 413)
        self.assertEqual(self.post("session", {})[0], 200)


if __name__ == "__main__":
    unittest.main()
