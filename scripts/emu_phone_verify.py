#!/usr/bin/env python3
"""操控手机 L1+L2 模拟器验收（家里 WSL Pixel 6 AVD 跑）。

前置：模拟器已起、adb 在 PATH 或 ~/sam-emu/platform-tools/adb。
用法：python3 scripts/emu_phone_verify.py [apk路径]
流程：装包→开无障碍服务（settings put secure）→启动小桃截图
→深链打开时钟（L1）截图→打开系统设置（L2 目标页）截图。
截图落 report/phone-emu/shots/。
注意：勿 pm clear（踩数据）；装包用 install -r。
**禁用 uiautomator dump**：UiAutomation 注册会顶掉已开启的无障碍服务
且不恢复（enabled_accessibility_services 被清，2026-12-23 实测），
节点树改走小桃自己的 PhoneControl.snapshot（CDP 调
__xiaotaoPhoneControl.execute，悬浮确认用 adb input 扮用户点）。
真代操作全链脚本与证据见 report/phone-emu-20261223/。
"""
import os, subprocess, sys, time

APK = sys.argv[1] if len(sys.argv) > 1 else "android/app/build/outputs/apk/debug/app-debug.apk"
ADB = os.path.expanduser("~/sam-emu/sdk/platform-tools/adb")
if not os.path.exists(ADB):
    ADB = "adb"
PKG = "top.caixuf.superagent"
SVC = f"{PKG}/.phonecontrol.XiaotaoAccessibilityService"
SHOTS = "report/phone-emu/shots"
os.makedirs(SHOTS, exist_ok=True)

def run(*args, check=False):
    r = subprocess.run([ADB, *args], capture_output=True, text=True)
    print("$ adb", " ".join(args), "->", (r.stdout or r.stderr).strip()[:200])
    if check and r.returncode != 0:
        sys.exit(f"失败: {args}")
    return r

def shot(name):
    run("shell", "screencap", "-p", f"/sdcard/{name}.png")
    run("pull", f"/sdcard/{name}.png", f"{SHOTS}/{name}.png")
    print("截图:", f"{SHOTS}/{name}.png")

run("install", "-r", APK, check=True)
# 开无障碍服务（模拟器可直写 secure settings；真机走设置页+受限设置引导）
run("shell", "settings", "put", "secure", "enabled_accessibility_services", SVC)
run("shell", "settings", "put", "secure", "accessibility_enabled", "1")
time.sleep(2)
run("shell", "settings", "get", "secure", "enabled_accessibility_services")
run("shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1")
time.sleep(4)
shot("01-xiaotao-home")
# L1 深链：打开时钟（SET_ALARM 预填，不自动保存）
run("shell", "am", "start", "-a", "android.intent.action.SET_ALARM",
    "--ei", "android.intent.extra.alarm.HOUR", "7",
    "--ei", "android.intent.extra.alarm.MINUTES", "30")
time.sleep(3)
shot("02-l1-alarm-prefill")
run("shell", "input", "keyevent", "4")  # back
time.sleep(1)
# L2 目标页：系统设置（无障碍节点树应可读）
run("shell", "am", "start", "-a", "android.settings.SETTINGS")
time.sleep(3)
shot("03-l2-settings-target")
print("完成：核对三张截图；节点树/悬浮急停/确认走 CDP 真代操作脚本"
      "（禁用 uiautomator dump，会顶掉无障碍服务）。")
