# Neko Echo project instructions

## Scope and status

- Start with [README](README.md), the [product requirements](docs/PRD.md) and [system design](docs/HLD.md). Use the [roadmap](docs/ROADMAP.md) for delivery order and follow the scoped design linked by each task. These documents are under review. The checkout retains reusable parts, not a complete new client. Do not infer shipped behavior from the documents or mockups.
- The owner and invited friends use Android phones. Keep user-facing documentation in Chinese and agent instructions in English. This repository is public. Never include private audio, transcripts, device details, keys, backups, runtime data or local environment files in logs, issues or commits.
- Keep one phone-owned timeline and one agent. The computer is optional. No legacy upgrade contract. Check actual native and ASR tests before changing their behavior. Keep draft behavior separate from implemented behavior.
- For T03 use the [accepted HTML v3 reference](design/echo/index.html) and the ROADMAP T03 checklist. Compare Android captures against the same states and viewport. Keep simulated actions distinct from live services. For design work, [the early prototype](design/mobile/index.html) is a reference for the cats and motion, with simulated data. New navigation follows the PRD. Keep the original assets intact.

## Evidence

- For capture and playback consult [Android feasibility](docs/02-可行性-手机端与音频理解.md). For OEM changes consult [compatibility research](docs/05-机型兼容与保活.md) and [guide data](compat/oem-guides.json). Verify behavior on real devices. Learn from TaoSheng (FSL-1.1-MIT) without copying its code.
- For analysis and letters read [source research](docs/01-调研-视频与云玦.md). Distinguish observed facts, inferred patterns and user corrections. Never diagnose emotion or health.
- Record product behavior in PRD and design boundaries in HLD. Preserve requirement IDs. Only add detailed design or decision notes for concrete needs. Check model and asset licensing independently of the repository license.

## Delivery

- Use the [GitHub binding](.agents/dev-flow.json) for fanyeke/xpin against origin/develop. Use one task branch and PR per delivery. Keep three independent implementation slots filled when ready. Review batches of three PRs, test and integrate sequentially, then retest before retiring worktrees. Verify authorization before external writes. Reserve main for owner-approved releases after manual APK testing. Keep concurrent writers isolated with dev-worktree where needed.
- Start deterministic changes with a failing behavior check. Run node .agents/scripts/verify-docs.mjs --root . after documentation edits. Run bash scripts/ci.sh locally before pushing. A run with SKIP_ANDROID=1 is partial. Keep GitHub Actions manual only. Never treat a skipped suite or a retained library test as an application acceptance result.

<!-- dev-init:start -->
## Project guidance

- For purpose and setup, start with [README.md](README.md).
- For tracked work, use `dev-flow` and verify the tracker, review remote and integration branch in the [project binding](.agents/dev-flow.json).
- When planning, implementing or reviewing a change, each contributor checks [recent lessons](LESSONS.md) and the applicable [engineering standards](docs/code-standards.md).
- When an earlier choice constrains the work, consult the relevant implemented [decision notes](.agents/notes/README.md). Treat proposals as open and archives as history.
- Exclude `.agents/scratch/` from routine searches, implementation, review and durable links. Temporary research carries no requirements or decision authority.
- During intake, reproduce the symptom and agree on examples. At implementation, trace the cause. For deterministic changes, start with a failing behavior test, verify the fix and check a nearby case that should remain unchanged.
- For independent work, give each agent the project root, its scope and a check it can run. The lead verifies the combined result.
- Run project checks from the documented directory. After changing guidance or before pushing, run `node .agents/scripts/verify-docs.mjs` from the root ([validator](.agents/scripts/verify-docs.mjs)). Report actual results and remaining gaps.
<!-- dev-init:end -->
