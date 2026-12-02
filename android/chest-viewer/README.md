# 回声原野胸屏测试 APK

适用于小方 RK3568 的 Android 11 主显示器。包名为 `org.echowilds.chest`，可与原有机器人终端并存。应用以横屏全屏运行，启动到副显示器时会退出。胸屏需要可用的 Android System WebView。

## 在胸屏上玩

0.4.0 的游戏、怪兽立绘和特效随 APK 安装。RK3568 胸屏保存进度并匹配口令。小方的麦克风阵列接在 RK3588 语音板上，收音时由机器人内的 Orin 转发 16 kHz 单声道音频。配对完成后，电脑可以断开。

在 Orin 上准备仓库中的 `dist/echo-wilds-chest-debug.apk` 和 `android/orin-mic/` 目录，使用已有小方媒体桥的用户登录。先用 `adb devices -l` 确认目标胸屏，然后在以下命令中用其序列号替换 `SERIAL`。安装时使用与旧版相同的签名，可保留应用数据。

```sh
adb -s SERIAL install -r dist/echo-wilds-chest-debug.apk
sh android/orin-mic/install-on-orin.sh SERIAL
adb -s SERIAL shell am start --display 0 -n org.echowilds.chest/.MainActivity
```

配对脚本启用 Orin 的用户服务 `echo-wilds-mic.service`，自动生成游戏配对凭据并写入指定胸屏。再次运行会复用现有凭据。日常游玩时从应用列表打开「回声原野 · 胸屏」即可。

1. 在胸屏选一只初始伙伴，点击「开始训练」。
2. 点「开启麦克风」，首次录音时允许应用使用麦克风。看到「倾听中」后，对小方说一次「撞击」，停顿半秒。录入范本后会自动进入首战。
3. 首战可以示范「快闪开」或跳过。看到持续倾听提示后直接喊口令，两句间稍作停顿。对手蓄力时开始喊闪避口令，可提高这一次的闪避率。技能、双方体力与战斗结果都在胸屏上。后续每赢一场野外战斗获得 1 点灵感，可以重复挑战同一个对手。初始「撞击」之外共有六门课程，五门各 1 点，「空谷共鸣」2 点，全部学会后共有七项技能。

## 离线看对战

以下命令切换到三场自动循环的对战演示，可以断开 Orin 检查画面。回到游戏时重新执行上面的默认启动命令。

```sh
adb -s SERIAL shell am start --display 0 -n org.echowilds.chest/.MainActivity --ez demo true
```

## 实时观战

运行仓库的胸屏联调脚本，或在电脑启动服务并开启游戏里的胸屏投放，再设置 USB 反向转发：

```sh
adb -s SERIAL reverse --no-rebind tcp:18765 tcp:8765
adb -s SERIAL shell am start --display 0 -n org.echowilds.chest/.MainActivity --ez live true
```

此模式下玩家在电脑上操作、录制口令，在游戏页脚点击「投放到小方胸屏」。胸屏通过固定地址 `http://127.0.0.1:18765/chest/` 显示战况。USB 转发中断后，恢复转发即可重新同步。结束联调可用 `adb -s SERIAL reverse --remove tcp:18765` 释放此映射。

## 从源码构建

准备 JDK 17、Android SDK Platform 35、Android SDK Build Tools 35.0.0、Node.js 22 或更新版本、Bash 和 zip。设置 `JAVA_HOME` 和 `ANDROID_HOME` 后，从仓库根目录执行：

```sh
./android/chest-viewer/build.sh
```

脚本打包 `web/` 下的可玩游戏，调用 `tools/chest_demo.mjs` 生成演示素材，使用 javac、D8、aapt 和 zipalign 打包，再用 apksigner 完成签名和验证，输出到 `dist/echo-wilds-chest-debug.apk`。工具备齐后可以离线构建。默认签名文件为本机的 `~/.android/debug.keystore`，缺少时会创建标准 Android 调试密钥。不同机器使用不同调试密钥，更新同一台测试设备时请保持签名一致。

若 SDK 各组件位于不同目录，可以单独设置 `ANDROID_PLATFORM_JAR` 和 `ANDROID_BUILD_TOOLS_DIR`。测试签名可以通过 `ANDROID_DEBUG_KEYSTORE` 指定，使用标准的 Android 调试别名和密码。

## 前两版实机画面

下图来自 0.2.0 在 RK3568 的 1920×1080 主显示器上的离线演示，画面中琥珀岩犰正在反击。0.1.1 也已验证[电脑实时投放](../../docs/xiaofang-live.webp)。

![小方胸屏上的琥珀岩犰使出「守心一击」，苔耳狐受到反击](../../docs/xiaofang-v02.webp)

## 通过 Orin 投放电脑战况

Mac 通过 SSH 登录 Orin，Orin 通过内网 ADB 连接胸屏。用现场已授权的 SSH 目标替换下文的 ORIN，用 Orin 上 `adb devices -l` 显示的胸屏序列号替换 SERIAL。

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

3. 在 Mac 打开游戏，点击页脚的「投放到小方胸屏」，再进入野外对战。Mac 负责游戏存档、出招和麦克风录音，胸屏自动同步。要切换到离线循环演示，将启动参数换成 `--ez demo true`。要回到胸屏自己的游戏，省略启动参数。
4. 测试结束后在游戏页脚停止投放。可在 Orin 上退出测试应用并释放本次映射，然后退出 SSH。

   ```sh
   adb -s SERIAL shell am force-stop org.echowilds.chest
   adb -s SERIAL reverse --remove tcp:18765
   ```
