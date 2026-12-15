#!/usr/bin/env bash
# Usage: video.sh <input.webm|.mp4> <output.mp4> [hold-seconds]
# Turns a raw browser recording into evidence a reviewer can watch inline on GitHub:
#   1. H.264 + yuv420p + faststart in an .mp4. Playwright can only record VP9 .webm,
#      which GitHub does not play inline in a PR comment and Safari often will not play.
#   2. Idle time removed. A recording runs on the wall clock, so every pause while the
#      agent thinks between actions is in it (a 2-minute video can sit on the first screen
#      for 90 seconds). Any stretch where the picture does not change is cut down to
#      `hold-seconds` (default 1.5), so each action is followed by a beat to see its result.
# Needs ffmpeg with libx264. Prints one line to stderr: "<in_s>s -> <out_s>s, <bytes> bytes".
# Exit 0 on success, 2 when it could not produce the file (the input is left untouched).
set -euo pipefail
in="${1:?input video}"; out="${2:?output .mp4}"; hold="${3:-1.5}"
command -v ffmpeg >/dev/null || { echo "ffmpeg not found" >&2; exit 2; }
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT

dur() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }
# WebM from Playwright often has no container duration; fall back to counting frames.
total="$(dur "$in")"
if [ -z "$total" ] || [ "$total" = "N/A" ]; then
  total="$(ffmpeg -hide_banner -i "$in" -f null - 2>&1 | grep -oE 'time=[0-9:.]+' | tail -1 | sed 's/time=//' | awk -F: '{print $1*3600+$2*60+$3}')"
fi

# 1. Find frozen stretches (>= 1s with no visible change; -50dB ignores a blinking caret).
ffmpeg -hide_banner -nostats -i "$in" -vf "freezedetect=n=-50dB:d=1" -an -f null - 2>"$work/freeze.log" || true

# 2. Build a select expression that drops everything in a freeze after the first `hold` seconds.
awk -v hold="$hold" -v total="$total" '
  /freeze_start/ { s = $NF }
  /freeze_end/   { e = $NF; if (e - s > hold + 0.2) printf "%s%.3f,%.3f", (n++ ? " " : ""), s + hold, e; s = "" }
  END { if (s != "" && total - s > hold + 0.2) printf "%s%.3f,%.3f", (n++ ? " " : ""), s + hold, total + 1 }
' "$work/freeze.log" >"$work/cuts.txt"

expr="1"
for cut in $(cat "$work/cuts.txt"); do expr="$expr*not(between(t,${cut}))"; done
cat >"$work/filter.txt" <<EOF
select='${expr}',setpts=N/FRAME_RATE/TB,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p
EOF

# 3. Encode. -fps_mode cfr keeps the re-timed frames evenly spaced.
ffmpeg -hide_banner -loglevel error -y -i "$in" -filter_script:v "$work/filter.txt" -fps_mode cfr -r 25 \
  -c:v libx264 -preset veryfast -crf 28 -movflags +faststart -an "$work/out.mp4" \
  || { echo "ffmpeg failed" >&2; exit 2; }

mkdir -p "$(dirname "$out")"
mv "$work/out.mp4" "$out"
echo "$(printf '%.0f' "$total")s -> $(printf '%.0f' "$(dur "$out")")s, $(wc -c <"$out" | tr -d ' ') bytes" >&2
