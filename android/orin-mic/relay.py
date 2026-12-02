"""Expose only the microphone side of XiaoFang's onboard media bridge to its chest."""
import base64
import binascii
import hashlib
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import UUID


CHEST_IP = '192.168.50.3'
ORIN_IP = '192.168.50.1'
ROUTES = {
    ('POST', '/robot-mic/start'): '/start?camera=rk3588',
    ('GET', '/robot-mic/poll'): '/poll',
    ('POST', '/robot-mic/stop'): '/stop',
}


class Microphone(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Polling is frequent. Neither credentials nor audio belong in logs.
        pass

    def reply(self, status, data=b'', mime='text/plain; charset=utf-8'):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def handle_mic(self):
        route = ROUTES.get((self.command, self.path))
        if route is None:
            return self.reply(404)
        token = self.headers.get('X-Echo-Token', '')
        if self.client_address[0] != CHEST_IP or not hmac.compare_digest(
                token.encode(), self.server.game_token):
            return self.reply(403)
        try:
            session = UUID(self.headers.get('X-Echo-Session', ''))
        except ValueError:
            return self.reply(400)
        # Give game leases a distinct ID space, separate from robot calls.
        call = UUID(bytes=hmac.digest(self.server.game_token, session.bytes, hashlib.sha256)[:16], version=4)
        headers = {'X-Xiaofang-Key': self.server.bridge_key, 'X-Xiaofang-Call': str(call)}
        request = Request(f'http://{ORIN_IP}:19091{route}', method=self.command, headers=headers)
        try:
            with urlopen(request, timeout=25 if self.path.endswith('/start') else 12) as result:
                if route == '/poll':
                    data = base64.b64decode(json.load(result)['audio'], validate=True)
                    return self.reply(200, data, 'application/octet-stream')
                return self.reply(200)
        except HTTPError as error:
            with error:
                self.reply(error.code if error.code in (409, 503) else 502)
        except (URLError, OSError, ValueError, KeyError, binascii.Error):
            self.reply(502)

    do_GET = do_POST = handle_mic


def main():
    home = Path.home()
    game_token = Path(os.getenv('ECHO_MIC_TOKEN_FILE', home / '.config/echo-wilds/mic-token')).read_bytes().strip()
    bridge_key = Path(os.getenv('ECHO_BRIDGE_KEY_FILE', home / 'xiaofang-media-bridge/key')).read_text().strip()
    if len(game_token) != 64 or not bridge_key:
        raise ValueError('Missing microphone pairing credentials')
    with ThreadingHTTPServer((ORIN_IP, 18768), Microphone) as server:
        server.game_token = game_token
        server.bridge_key = bridge_key
        server.serve_forever()


if __name__ == '__main__':
    main()
