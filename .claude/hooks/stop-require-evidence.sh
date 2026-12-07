#!/usr/bin/env bash
# Stop hook: an agent may not finish a session that changed app code unless it
# left evidence from driving the app for the current commit:
# bloom/evidence/<sha>/report.md, at least one screenshot in screens/, and every
# relative link in the report pointing at a file that exists. It checks that
# evidence exists, not that the app passed. Exit 2 blocks and tells the agent
# why. Skipped entirely if bloom/.waive exists (a person creates that).
input="$(cat)"
if printf '%s' "$input" | grep -Eq '"stop_hook_active"[[:space:]]*:[[:space:]]*true'; then exit 0; fi

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
[ -f "$root/bloom/config.json" ] || exit 0
[ -f "$root/bloom/.waive" ] && exit 0
cd "$root" || exit 0

client="$(grep -oE '"client"[[:space:]]*:[[:space:]]*"[^"]+"' "$root/bloom/config.json" | head -1 | sed -E 's/.*"([^"]+)"$/\1/')"
if [ -z "${NEON_API_KEY:-}" ] && [ ! -f "$HOME/.bloom-secrets/${client}.env" ]; then exit 0; fi

base=""
for ref in origin/qa origin/main; do
  if git rev-parse --verify -q "$ref" >/dev/null; then
    base="$(git merge-base HEAD "$ref" 2>/dev/null)"
    [ -n "$base" ] && break
  fi
done
[ -n "$base" ] || exit 0

changed="$( { git diff --name-only "$base" HEAD; git diff --name-only; git diff --name-only --cached; git ls-files --others --exclude-standard; } | sort -u )"
relevant="$(printf '%s\n' "$changed" | grep -Ev '^$|^(bloom|\.claude|docs)/|^CLAUDE\.md$|\.md$' || true)"
[ -n "$relevant" ] || exit 0

uncommitted="$(git status --porcelain | grep -Ev ' (bloom|\.claude|docs)/|CLAUDE\.md|\.md$' || true)"
if [ -n "$uncommitted" ]; then
  echo "bloom: app code has uncommitted changes. Commit first; evidence belongs to one commit. Then follow /bloom-verify." >&2
  exit 2
fi

# Evidence belongs to the last commit that changed app code. Commits after it
# that only touch bloom/, .claude/ or docs do not invalidate it, so evidence
# for any commit from that one up to HEAD counts.
app_sha="$(git log -1 --format=%H "$base"..HEAD -- . ':(exclude)bloom' ':(exclude).claude' ':(exclude)docs' ':(exclude)*.md' ':(exclude)CLAUDE.md')"
[ -n "$app_sha" ] || app_sha="$(git rev-parse HEAD)"
problem=""
for sha in $(git rev-list "$app_sha"^..HEAD 2>/dev/null || git rev-parse HEAD); do
  dir="$root/bloom/evidence/$sha"
  if problem="$("$root/bloom/check-evidence.sh" "$dir" 2>&1)"; then exit 0; fi
done
echo "bloom: app code changed on this branch but there is no complete evidence for commit ${app_sha:0:8} (or a later bloom-only commit): $problem. Follow /bloom-verify: drive the app, save screenshots under bloom/evidence/<sha>/screens, and write bloom/evidence/<sha>/report.md. Report failures and what you could not check faithfully." >&2
exit 2
