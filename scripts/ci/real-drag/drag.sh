#!/usr/bin/env bash
# A real drag of a PNG file from the desktop onto the harness page in a real browser, by mouse
# events the operating system posts (cliclick), on a macOS runner: `real-file-drag.yml` runs it.
# The browser opens as a person's does (`open -a`), never under WebDriver, whose windows take no
# real pointer input. A screenshot follows every step, into <shots>.
#
#   drag.sh <safari|chrome|firefox> <app origin> <collector origin> <png> <shots>
#
# The page reports where its aim word sits on the screen (`drag-log.ts`); Finder pins the file's
# icon on the desktop at a known point. The drag goes from one to the other, slowly, and holds.
set -euo pipefail
PS4='+ $(date +%T) '
set -x

browser=$1 app=$2 collector=$3 png=$4 shots=$5
mkdir -p "$shots"
step=0
shot() {
	step=$((step + 1))
	limit 20 screencapture -x -C "$shots/$browser-$(printf %02d $step)-$1.png" || echo "screencapture failed at $1"
	# Safari's page is missing from a whole-screen capture on the runner; its window alone may not be.
	[ "$browser" = safari ] && window=$(limit 10 "$RUNNER_TEMP/window-id" Safari) &&
		limit 20 screencapture -x -o -l "$window" "$shots/$browser-$(printf %02d $step)-$1-window.png" || true
}
encode() { python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' "$1"; }
# macOS ships no `timeout`; a prompt nobody answers would hang the step.
limit() { perl -e 'alarm shift; exec @ARGV' "$@"; }
applescript() { limit 60 osascript "$@"; }

case $browser in
safari) process=Safari ;;
chrome) process='Google Chrome' ;;
firefox) process=Firefox ;;
*) echo "unknown browser $browser" && exit 2 ;;
esac
# A run that stops early still quits its browser, whose window would cover the next run's drag.
trap 'applescript -e "if application \"$process\" is running then tell application \"$process\" to quit" || true' EXIT

url="$app/test/editor?imagePaste=on&dragLog=$(encode "$collector/log?run=$browser")"
echo "opening $url"
shot start
# In the background: `open -n` with arguments has blocked on the runner without returning.
case $browser in
safari) open -a Safari "$url" & ;;
chrome)
	open -na 'Google Chrome' --args --user-data-dir="$RUNNER_TEMP/chrome-profile" \
		--no-first-run --no-default-browser-check "$url" &
	;;
firefox)
	# A fresh profile that skips the welcome tab and the default-browser question.
	mkdir -p "$RUNNER_TEMP/firefox-profile"
	cat >"$RUNNER_TEMP/firefox-profile/user.js" <<'EOF'
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("startup.homepage_welcome_url", "");
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);
user_pref("trailhead.firstrun.didSeeAboutWelcome", true);
EOF
	open -na Firefox --args -profile "$RUNNER_TEMP/firefox-profile" -new-window "$url" &
	;;
esac

place() { curl -sf --max-time 3 "$collector/place?run=$browser" || true; }
set +x
for i in $(seq 60); do
	[ -n "$(place)" ] && break
	[ $((i % 15)) = 5 ] && shot waiting
	sleep 1
done
set -x
shot opened
[ -n "$(place)" ] || { echo "the page never reported its place"; exit 1; }

read -r _ _ screen_w screen_h < <(applescript -e 'tell application "Finder" to get bounds of window of desktop' | tr -d ',')
echo "screen ${screen_w}x${screen_h}"
# The file on the desktop, its icon pinned at a known point (Finder's desktop position is in
# screen points); the browser takes the rest of the screen to its right.
sx=170 sy=320
cp "$png" "$HOME/Desktop/drop.png"
applescript <<EOF
tell application "Finder"
	close every window
	set desktop position of item "drop.png" of desktop to {$sx, $sy}
	get desktop position of item "drop.png" of desktop
end tell
EOF
want_w=$((screen_w - 350)) framed=0
frame() {
	applescript <<EOF
tell application "System Events" to tell process "$process"
	set frontmost to true
	set position of window 1 to {350, 30}
	set size of window 1 to {$1, $((screen_h - 60))}
end tell
EOF
}
frame "$want_w"
# Aim only once the page has reported the frame just set; a resize it never heard is nudged.
set +x
for i in $(seq 30); do
	target=$(place)
	[ -n "$target" ] || { sleep 1 && continue; }
	at=$(node -e 'const p = JSON.parse(process.argv[1]); console.log(p.window.x, p.window.width)' "$target")
	# A browser may round its frame by a point.
	[ "${at% *}" = 350 ] && [ $(( ${at#* } - want_w )) -ge -2 ] && [ $(( ${at#* } - want_w )) -le 2 ] && framed=1 && break
	[ $((i % 8)) = 0 ] && frame $((want_w - 1)) && frame "$want_w"
	sleep 1
done
set -x
shot placed
echo "page: $target"
[ "$framed" = 1 ] || echo "::warning::$browser: the page never reported the frame set, $at"
read -r tx ty < <(node -e 'const p = JSON.parse(process.argv[1]); console.log(p.target.x, p.target.y)' "$target")
echo "drag from $sx,$sy to $tx,$ty"
limit 20 cliclick "m:$sx,$sy"
shot hover

# Press on the icon, move in small steps (a drag starts past a few points), then hold over the
# word, wiggling, so the page hears dragenter and a run of dragover before the drop.
moves=""
for i in $(seq 1 40); do
	moves="$moves dm:$((sx + (tx - sx) * i / 40)),$((sy + (ty - sy) * i / 40))"
done
limit 60 cliclick -w 30 "dd:$sx,$sy" w:300 "dm:$((sx + 4)),$((sy + 4))" w:200 $moves
shot held
limit 60 cliclick -w 150 "dm:$((tx + 2)),$ty" "dm:$((tx - 2)),$ty" "dm:$tx,$((ty + 1))" "dm:$tx,$ty" w:800
shot before-drop
limit 20 cliclick "du:$tx,$ty"
sleep 3
shot dropped
