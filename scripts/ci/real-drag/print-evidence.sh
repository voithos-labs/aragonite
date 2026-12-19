#!/usr/bin/env bash
# Prints a real-drag run's evidence into the job log, each screenshot shrunk to a JPEG in base64
# between `shot <name>` and `end shot` lines, then every raw record: a reader who can read the
# log but not the artifact rebuilds the pictures from it.
#
#   print-evidence.sh <shots dir> <drag log dir>
shots=$1 logs=$2
for png in "$shots"/*.png; do
	[ -e "$png" ] || continue
	jpg="${png%.png}.jpg"
	sips -Z 1100 -s format jpeg -s formatOptions 45 "$png" --out "$jpg" > /dev/null
	echo "shot $(basename "$jpg")"
	base64 -b 76 -i "$jpg"
	echo "end shot"
done
for file in "$shots"/*.txt "$logs"/*.jsonl; do
	[ -e "$file" ] || continue
	echo "file $(basename "$file")"
	cat "$file"
	echo "end file"
done
