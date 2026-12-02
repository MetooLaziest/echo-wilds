"""Connect the Echo Wilds spectator to one XiaoFang chest using Android Debug Bridge."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = 'org.echowilds.chest'
APK = ROOT / 'dist/echo-wilds-chest-debug.apk'
DEVICE_PORT = 'tcp:18765'
CHEST_URL = 'http://127.0.0.1:18765/chest/'


def find_adb():
    candidates = [os.environ.get('ADB'), shutil.which('adb')]
    for key in ('ANDROID_HOME', 'ANDROID_SDK_ROOT'):
        if os.environ.get(key):
            candidates.append(Path(os.environ[key]) / 'platform-tools/adb')
    candidates.extend([Path.home() / 'Library/Android/sdk/platform-tools/adb',
                       '/private/tmp/xf-phone-build/sdk/platform-tools/adb'])
    for path in candidates:
        if path and os.access(path, os.X_OK):
            return str(path)
    raise ValueError('未找到 adb。请安装 Android Platform Tools，或设置 ADB 为 adb 可执行文件的路径。')


def run(args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=60)
    output = (result.stdout + result.stderr).strip()
    if result.returncode or any(line.startswith(('Error:', 'Failure [', 'Error type '))
                                for line in output.splitlines()):
        raise ValueError(output or 'ADB 命令失败。')
    return output


def select_device(adb, requested):
    listing = run([adb, 'devices', '-l'])
    devices = {fields[0]: fields[1] for line in listing.splitlines()
               if len(fields := line.split()) >= 2 and fields[1] in ('device', 'offline', 'unauthorized')}
    if requested:
        if devices.get(requested) != 'device':
            raise ValueError('指定设备未就绪。请检查 USB 或无线调试连接。\n' + listing)
        return requested
    if len(devices) != 1 or 'device' not in devices.values():
        raise ValueError('需要一台已授权的胸屏。多台设备时使用 --serial 指定，未授权时请在设备端确认 USB 调试。\n' + listing)
    serial = next(iter(devices))
    board = run([adb, '-s', serial, 'shell', 'getprop', 'ro.board.platform']).lower()
    model = run([adb, '-s', serial, 'shell', 'getprop', 'ro.product.model']).lower()
    if '3568' not in board + model:
        raise ValueError('当前设备未报告 RK3568。确认它是目标胸屏后用 --serial ' + serial + ' 运行。')
    return serial


def ensure_server(port):
    origin = f'http://127.0.0.1:{port}'
    def available():
        try:
            with urlopen(origin + '/api/chest/state', timeout=1) as response:
                state = json.load(response)
            if not isinstance(state, dict) or not {'revision', 'state', 'stale'} <= state.keys():
                raise ValueError('端口已被其他服务占用，请使用 --port 指定空闲端口。')
            return True
        except URLError as exc:
            if getattr(exc, 'code', None):
                raise ValueError('当前端口上的服务不支持胸屏，请重新启动新版游戏或指定其他端口。') from exc
            return False
    if not available():
        server = subprocess.Popen([sys.executable, str(ROOT / 'server.py'), '--port', str(port)],
                                  cwd=ROOT, start_new_session=True, stdout=subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL)
        for _ in range(30):
            if server.poll() is not None:
                break
            if available():
                return origin
            time.sleep(0.1)
        if server.poll() is None:
            server.terminate()
        raise ValueError('本机游戏服务未能启动。')
    return origin


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--serial', help='adb devices 列出的胸屏序列号')
    parser.add_argument('--port', default=8765, type=int, help='Mac 游戏服务端口')
    parser.add_argument('--browser', action='store_true', help='在系统浏览器打开观战页')
    parser.add_argument('--stop', action='store_true', help='退出独立观战应用并解除本测试的转发')
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        raise ValueError('端口应为 1 至 65535。')
    adb = find_adb()
    device = [adb, '-s', select_device(adb, args.serial)]
    mappings = [line.split()[-2:] for line in run(device + ['reverse', '--list']).splitlines()]
    mapping = [DEVICE_PORT, 'tcp:' + str(args.port)]
    if any(pair and pair[0] == DEVICE_PORT and pair != mapping for pair in mappings):
        raise ValueError('设备端 18765 已被其他转发占用。请先确认现有映射。')
    if args.stop:
        if args.browser:
            print('请在胸屏浏览器退出观战页。')
        else:
            run(device + ['shell', 'am', 'force-stop', PACKAGE])
        if mapping in mappings:
            run(device + ['reverse', '--remove', DEVICE_PORT])
        print('已结束胸屏测试。')
        return

    origin = ensure_server(args.port)
    if mapping not in mappings:
        run(device + ['reverse', '--no-rebind', *mapping])
    try:
        if args.browser:
            run(device + ['shell', 'am', 'start', '-W', '--display', '0', '-a',
                          'android.intent.action.VIEW', '-d', CHEST_URL])
        else:
            if not APK.is_file():
                raise ValueError('缺少胸屏 APK。请构建安装包，或用 --browser 试用设备浏览器。')
            print(run(device + ['install', '-r', str(APK)]))
            print(run(device + ['shell', 'am', 'start', '-W', '--display', '0', '-n',
                                PACKAGE + '/.MainActivity', '--ez', 'live', 'true']))
    except (OSError, subprocess.SubprocessError, ValueError):
        if mapping not in mappings:
            run(device + ['reverse', '--remove', DEVICE_PORT])
        raise
    print('胸屏观战入口已启动。在 Mac 打开 ' + origin + '/#battle ，点击页脚的「投放到小方胸屏」，再开始对战。')


if __name__ == '__main__':
    try:
        main()
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        sys.exit(str(error))
