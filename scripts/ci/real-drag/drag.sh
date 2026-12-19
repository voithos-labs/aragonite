#!/usr/bin/env bash
# A real drag of a PNG file from a Finder window onto the harness page in a real browser, by mouse
# events the operating system posts (cliclick), on a macOS runner: `real-file-drag.yml` runs it.
# The browser opens as a person's does (`open -a`), never under WebDriver, whose windows take no
# real pointer input. A screenshot follows every step, into <shots>.
#
#   drag.sh <safari|chrome|firefox> <app origin> <collector origin> <png> <shots>
#
# The page reports where its aim word sits on the screen (`drag-log.ts`); Accessibility reports
# where Finder drew the file's icon. The drag goes from one to the other, slowly, and holds.
set -euo pipefail
PS4='+ $(date +%T) '
set -x

browser=$1 app=$2 collector=$3 png=$4 shots=$5
mkdir -p "$shots"
step=0
shot() {
	step=$((step + 1))
	limit 20 screencapture -x "$shots/$browser-$(printf %02d $step)-$1.png" || echo "screencapture failed at $1"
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
	mkdir -p "$RUNNER_TEMP/firefox-profile"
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

# The desktop's size, then Finder on the left and the browser on the right.
read -r _ _ screen_w screen_h < <(applescript -e 'tell application "Finder" to get bounds of window of desktop' | tr -d ',')
echo "screen ${screen_w}x${screen_h}"
folder=$RUNNER_TEMP/drag-source
mkdir -p "$folder" && cp "$png" "$folder/drop.png"
applescript <<EOF
tell application "Finder"
	activate
	set w to make new Finder window to (POSIX file "$folder" as alias)
	set current view of w to icon view
	set bounds of w to {0, 60, 480, 520}
end tell
EOF
applescript <<EOF
tell application "System Events" to tell process "$process"
	set frontmost to true
	set position of window 1 to {500, 60}
	set size of window 1 to {$((screen_w - 520)), $((screen_h - 100))}
end tell
EOF
sleep 2
shot placed
target=$(place)
echo "page: $target"
read -r tx ty < <(node -e 'const p = JSON.parse(process.argv[1]); console.log(p.target.x, p.target.y)' "$target")

# Finder's icon for the file, by its name in the window's Accessibility tree.
applescript <<'EOF' >"$shots/$browser-finder-tree.txt"
tell application "System Events" to tell process "Finder"
	set out to ""
	repeat with e in (entire contents of window 1)
		try
			set p to position of e
			set s to size of e
			set out to out & (role of e) & tab & (name of e as text) & tab & (item 1 of p) & tab & (item 2 of p) & tab & (item 1 of s) & tab & (item 2 of s) & linefeed
		end try
	end repeat
	return out
end tell
EOF
icon=$(awk -F'\t' '$2 == "drop.png" && $1 == "AXImage" { print; exit }' "$shots/$browser-finder-tree.txt")
[ -n "$icon" ] || icon=$(awk -F'\t' '$2 == "drop.png" { print; exit }' "$shots/$browser-finder-tree.txt")
[ -n "$icon" ] || { echo "no drop.png in Finder's tree:"; cat "$shots/$browser-finder-tree.txt"; exit 1; }
echo "icon: $icon"
read -r sx sy < <(echo "$icon" | awk -F'\t' '{ printf "%d %d\n", $3 + $5 / 2, $4 + $6 / 2 }')
echo "drag from $sx,$sy to $tx,$ty"

# Press on the icon, move in small steps (a drag starts past a few points), then hold over the
# word, wiggling, so the page hears dragenter and a run of dragover before the drop.
moves=""
for i in $(seq 1 40); do
	moves="$moves dm:$((sx + (tx - sx) * i / 40)),$((sy + (ty - sy) * i / 40))"
done
limit 60 cliclick -w 30 "m:$sx,$sy" w:300 "dd:$sx,$sy" w:300 "dm:$((sx + 4)),$((sy + 4))" w:200 $moves
shot held
limit 60 cliclick -w 150 "dm:$((tx + 2)),$ty" "dm:$((tx - 2)),$ty" "dm:$tx,$((ty + 1))" "dm:$tx,$ty" w:800
shot before-drop
limit 20 cliclick "du:$tx,$ty"
sleep 3
shot dropped
applescript -e "quit app \"$process\"" || true
