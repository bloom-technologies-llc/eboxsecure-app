---
name: bloom-pr
description: Open the pull request for a verified branch and attach the evidence (report, screenshots, videos). Use for /bloom-pr, by hand or as the last step of /bloom-feature.
---

# Open the PR with the evidence attached

1. **Gate.** The git tree must be clean, the branch must have commits beyond its base, and `bloom/check-evidence.sh bloom/evidence/$(git rev-parse HEAD)` must pass. If it does not, stop and run `/bloom-verify` first; never open a PR on evidence from an older commit.
2. **Independent pass.** Unless the diff is exempt (docs and copy only, `bloom/` or `.claude/` only, or a refactor with no behavior change), `bloom/evidence/<sha>/independent.md` must exist for HEAD. From `/bloom-feature` it always does. On a manual run without it, tell the person and ask whether to open the PR anyway; for schema or migrations, auth or other people's data, say plainly that this is the case that most needs it. If they say yes, or the diff is exempt, the PR body states that no independent pass was done and why.
3. **Publish.** `./bloom/control publish`. It pushes the evidence to the `bloom-evidence` branch (screenshots, `.mp4` videos with idle time cut, readbacks) and writes `bloom/evidence/<sha>/pr-comment.md`.
4. **Open the PR.** Push the branch and open it into the base branch from `bloom/PRODUCT.md` (or the parent branch if it is stacked). The body has: what changed and why; **Verified**, copied from the report (every PASS, and every FAIL stated plainly); **Not verified / limits**, copied from the report's "Not checked"; the independent-pass status: its PASS, FAIL and NOT CHECKED, and its code-review findings with their severity, copied the same way; and **Deferred findings**, copied from `bloom/evidence/<sha>/deferred.md` (each finding and its reason), or "none" if there is no such file. Do not soften a FAIL.
5. **Attach.** `gh pr comment <number> --body-file bloom/evidence/<sha>/pr-comment.md`. It embeds the screenshots and the videos. Always a new comment; never edit one you did not write.
6. **Hand back** the PR link, and link it to the thread if a tool for that exists.

Evidence on `bloom-evidence` comes from isolated instances with synthetic users only. If anything real could appear in a screenshot or video, do not publish it; say so instead.
