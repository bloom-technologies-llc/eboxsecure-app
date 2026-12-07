#!/usr/bin/env bash
# Usage: check-evidence.sh <bloom/evidence/<sha> directory>
# Exit 0 when the evidence is complete: report.md exists, screens/ holds at
# least one screenshot, and every relative link in report.md points at a file
# that exists. Otherwise print the problem on stderr and exit 2. It checks that
# evidence exists, not that the app passed. The Stop hook and `publish` share it.
dir="${1%/}"
[ -f "$dir/report.md" ] || { echo "no report.md" >&2; exit 2; }
ls "$dir"/screens/*.png >/dev/null 2>&1 || { echo "no screenshot in screens/" >&2; exit 2; }
missing="$(grep -oE '\]\([^)#]+\)' "$dir/report.md" | sed -E 's/^\]\(//; s/\)$//' | grep -Ev '^(https?:|mailto:|/)' | while IFS= read -r link; do [ -e "$dir/$link" ] || echo "$link"; done)"
[ -z "$missing" ] || { echo "report.md links to files that do not exist: $(printf '%s' "$missing" | tr '\n' ' ')" >&2; exit 2; }
exit 0
