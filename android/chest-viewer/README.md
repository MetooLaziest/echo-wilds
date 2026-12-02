# 回声原野胸屏测试 APK

适用于小方 RK3568 的 Android 11 主显示器。包名为 `org.echowilds.chest`，可与原有机器人终端并存。应用以横屏全屏运行，启动到副显示器时会退出。胸屏需要可用的 Android System WebView。

## 离线看对战

将仓库的 `dist/echo-wilds-chest-debug.apk` 安装到胸屏，在应用列表打开「回声原野 · 胸屏」。0.2.0 会循环播放由当前游戏规则生成的三场演示，包含伙伴技能、前后手像素特效、体力、闪避和逃跑。此模式适合检查现场的可读性、色彩和刷新效果。系统返回键可退出。安装后可断开数据线。

如使用 ADB，先通过 `adb devices -l` 核对设备，并用真实序列号替换下列 `SERIAL`。在仓库根目录执行：

```sh
adb -s SERIAL install -r dist/echo-wilds-chest-debug.apk
adb -s SERIAL shell am start --display 0 -n org.echowilds.chest/.MainActivity
```

## 实时观战

运行仓库的胸屏联调脚本，或在电脑启动服务并开启游戏里的胸屏投放，再设置 USB 反向转发：

```sh
adb -s SERIAL reverse --no-rebind tcp:18765 tcp:8765
adb -s SERIAL shell am start --display 0 -n org.echowilds.chest/.MainActivity --ez live true
```

玩家在电脑上操作、录制口令。胸屏仅显示战况。APK 只接受固定地址 `http://127.0.0.1:18765/chest/`，无麦克风和摄像头权限。USB 转发中断后，恢复转发即可重新同步。结束联调可用 `adb -s SERIAL reverse --remove tcp:18765` 释放此映射。

## 从源码构建

准备 JDK 17、Android SDK Platform 35、Android SDK Build Tools 35.0.0、Node.js 22 或更新版本、Bash 和 zip。设置 `JAVA_HOME` 和 `ANDROID_HOME` 后，从仓库根目录执行：

```sh
./android/chest-viewer/build.sh
```

脚本调用 `tools/chest_demo.mjs` 生成离线素材，使用 javac、D8、aapt 和 zipalign 打包，再用 apksigner 完成签名和验证，输出到 `dist/echo-wilds-chest-debug.apk`。工具备齐后可以离线构建。默认签名文件为本机的 `~/.android/debug.keystore`，缺少时会创建标准 Android 调试密钥。不同机器使用不同调试密钥，更新同一台测试设备时请保持签名一致。

若 SDK 各组件位于不同目录，可以单独设置 `ANDROID_PLATFORM_JAR` 和 `ANDROID_BUILD_TOOLS_DIR`。测试签名可以通过 `ANDROID_DEBUG_KEYSTORE` 指定，使用标准的 Android 调试别名和密码。

## 通过 Orin 在真机上测试

0.1.1 已在 RK3568 Android 11 的 1920×1080 主显示器上验证离线演示和实时观战。下图是该版本通过 ADB 从胸屏读取的实际画面。0.2.0 已验证解包后断网播放和实时状态兼容性，实物上的新版动画帧率仍待现场测试。

![小方胸屏实时对战，第六回合](../../docs/xiaofang-live.webp)

Mac 通过 SSH 登录 Orin，Orin 通过内网 ADB 连接胸屏。用现场已授权的 SSH 目标替换下文的 ORIN，用 Orin 上 `adb devices -l` 显示的胸屏序列号替换 SERIAL。包与战斗状态均通过本机和机器人内网传递。

1. 在 Mac 的项目目录启动 `python3 server.py`。另开终端连接 Orin，并将 Orin 的回环端口送回游戏服务。测试期间保持这个 SSH 窗口打开。

   ```sh
   ssh -o ExitOnForwardFailure=yes -R 127.0.0.1:28765:127.0.0.1:8765 ORIN
   ```

2. 首次安装时，在 Mac 的另一个终端执行 `scp dist/echo-wilds-chest-debug.apk ORIN:/tmp/echo-wilds-chest-debug.apk`。回到 Orin 的 SSH 窗口，核对设备并运行下列命令。

   ```sh
   adb devices -l
   adb -s SERIAL install -r /tmp/echo-wilds-chest-debug.apk
   adb -s SERIAL reverse --list
   adb -s SERIAL reverse --no-rebind tcp:18765 tcp:28765
   adb -s SERIAL shell am start -W --display 0 -n org.echowilds.chest/.MainActivity --ez live true
   ```

   如果列表已有完全相同的端口映射，可以跳过创建映射这一步。

3. 在 Mac 打开游戏，点击页脚的「投放到小方胸屏」，再进入野外对战。Mac 负责游戏存档、出招和麦克风录音，胸屏自动同步。要切换成离线循环演示，在 Orin 上用同一启动命令，将 `--ez live true` 改为 `--ez live false`。
4. 测试结束后在游戏页脚停止投放。可在 Orin 上退出测试应用并释放本次映射，然后退出 SSH。

   ```sh
   adb -s SERIAL shell am force-stop org.echowilds.chest
   adb -s SERIAL reverse --remove tcp:18765
   ```
