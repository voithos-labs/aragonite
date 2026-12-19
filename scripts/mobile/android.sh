#!/usr/bin/env bash
# Runs inside the booted emulator's step: records what the image ships (keyboard, Chrome), turns
# Chrome's first-run screens off, then runs the rows, which open the harness in Chrome.
# Usage: android.sh <out dir>
set -uo pipefail
OUT="$1"
mkdir -p "$OUT"

# The last screen and the device log go with the results, however the script ends. `adb logcat`
# waits for a device that dropped, for as long as it stays gone.
collect() {
	timeout 60 adb exec-out screencap -p > "$OUT/final.png"
	timeout 60 adb logcat -d > "$OUT/logcat.txt"
}
trap collect EXIT

# A freshly booted emulator's adbd can drop offline for a minute; every adb call below needs it up.
node --input-type=module -e "import { waitForDevice } from './scripts/mobile/android-device.mjs'; await waitForDevice();" || exit 1

# The emulator's built-in PS/2 keyboard makes Android report a hardware keyboard, and Gboard can
# then start in its hardware mode, which draws no keys. This keeps the on-screen keyboard regardless.
adb shell settings put secure show_ime_with_hard_keyboard 1

{
	echo "fingerprint: $(adb shell getprop ro.build.fingerprint)"
	echo "default keyboard: $(adb shell settings get secure default_input_method)"
	echo "on-screen keyboard beside a hardware one: $(adb shell settings get secure show_ime_with_hard_keyboard)"
	echo "keyboards:"
	adb shell ime list -a -s
	echo "chrome: $(adb shell dumpsys package com.android.chrome | grep -m1 versionName)"
} | tee "$OUT/probes.txt"

# No `adb root`: it restarts adbd, which can leave the emulator offline for the next command. Chrome
# reads its flags file from /data/local/tmp when it is the debug app.
FLAGS='_ --disable-fre --no-first-run --no-default-browser-check --remote-allow-origins=*'
adb shell "echo '$FLAGS' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
# A slow emulator's system apps can stop responding, and their dialog covers the page.
adb shell settings put global hide_error_dialogs 1
# Granted up front, or Chrome covers the page with a prompt asking for it.
adb shell pm grant com.android.chrome android.permission.POST_NOTIFICATIONS

node scripts/mobile/android-run.mjs "$OUT"
