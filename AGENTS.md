# Project instructions

## Purpose and boundary

xpin is a personal "life context recorder": an Android phone captures audio all day (VAD-gated, heart rate optional), a home computer transcribes and aligns it into one timeline, and a nightly agent writes feedback-driven review cards. It is a phone-only counterpart to the Yunjue AgentOS wearable demo; there is no hardware, no camera, no real-time processing and no medical or emotion diagnosis.

- Sole user and owner: the repository owner (self-use first). Chinese for human-facing docs, English for agent instructions.
- This checkout owns planning docs, the phone app and the computer service. There is no separate implementation repo.
- Current state (2026-12-30): all ten v0.1.0–v0.1.9 increments plus the docs alignment are merged to `main` (PRs #14–#26, merged 2026-12-30 10:08 CST after two review/fix rounds); a third fix round (stop-state reconcile, tombstone, list height, brand preview) is issue #27 / PR #28. Test counts on `main`: server 612, jest 242, Kotlin 235 (`bash scripts/ci.sh` → PASS). Private repo `github.com/fanyeke/xpin`, tracker GitHub Issues (binding `.agents/dev-flow.json`), parent issue #1 (children #2–#13, #27).

## Stack and layout

- Phone: Android only (no iOS, no HarmonyOS NEXT). React Native app (TypeScript). Recording, VAD, chunking and LAN upload live in a native Kotlin module driven by a `microphone` foreground service, never in the RN JS thread.
- Versions start at v0.1.0 and iterate as v0.1.x; each version is an end-to-end runnable increment.
- Computer: Node >= 22.5 (uses built-in `node:sqlite`), TypeScript. The Agent layer is three deterministic built-in `fetch` model calls (extract events, write cards, memory patch); `@earendil-works/pi-agent-core` waits until a tool loop is actually needed. ASR defaults to local SenseVoice with a whisper.cpp fallback, both local; the `ggml-large-v3-turbo` model lives at `~/.cache/whisper/` on the owner's Mac.
- Layout: `server/` (Node service), `phone/` (RN app and `phone/android` Kotlin module), `design/` (mockup, tokens, theme packs), `compat/` (`oem-guides.json` and its schema), `docs/` (`01–05`, `docs/dev/` per-version implementation notes with `server.md` as the current-state page, `docs/reports/`, `docs/appendix/`), `scripts/` (`ci.sh`, `fetch-models.sh`).
- Docs: `README.md` (one page), `docs/01-03` (research, feasibility, plan), `docs/04` (architecture, module list, data shapes, version sequence — the execution plan), `docs/05` (OEM keep-alive compatibility and its evidence), `docs/dev/` (what each version actually built), `docs/appendix/` (sources and transcripts).
- Design: `design/index.html` is the high-fidelity mockup (6 phone screens, 3 web pages) in the "light-novel cover + paper sheet" style; `design/DESIGN.md` holds the OKLCH tokens and typography, `design/PRODUCT.md` the product truth. Themes are plugin packs under `design/themes/<id>/` (`theme.json` + `cover.webp`), indexed by `design/themes/themes.json`; the mascot lives at `design/themes/mascot.webp`. Reuse these tokens, covers and theme manifests when building the RN app and the web pages.

## Product and research contracts

- Before designing or changing anything, read [the technical breakdown](docs/04-架构与技术拆解.md) for the layer map, module requirements, data shapes, API and the version sequence.
- Before designing or changing anything, read [the plan](docs/03-规划-架构与里程碑.md) for scope, architecture, milestones and the open decisions in section 6.
- When touching the phone capture path, read [the feasibility report](docs/02-可行性-手机端与音频理解.md) for Android foreground-service rules, OEM kill behaviour, VAD, storage and the device test checklist (section 11).
- When touching the 1.5 keep-alive guide, the 3.6 self-check or any OEM copy, read [the OEM compatibility doc](docs/05-机型兼容与保活.md) and [compat/oem-guides.json](compat/oem-guides.json) first.
- When touching analysis or card generation, read [the research report](docs/01-调研-视频与云玦.md) for what the reference product really does and which audio claims are weak signals.
- Treat `.agents/scratch/` as temporary research: exclude it from routine searches, implementation, review and durable links. It carries no requirement or decision authority.
- Reference implementation for the phone side is the open-source app TaoSheng (0xCoach/TaoSheng, Kotlin, FSL-1.1-MIT). Learn its foreground-service and OEM-survival approach; do not copy its code into this repository.

## Working commands

- CI runs on this Mac: `bash scripts/ci.sh` from the root is the gate. It runs verify-docs, server typecheck/lint/tests, phone jest and Android unit tests. `SKIP_ANDROID=1` skips the Gradle step. `.github/workflows/ci-light.yml` (docs + server only) is manual-dispatch only (`gh workflow run ci-light.yml`); it never triggers on PR or push, so it does not spend Actions minutes.
- After changing guidance or docs, run from the root: `node .agents/scripts/verify-docs.mjs --root .`
- Tracker inventory: `gh issue list -R fanyeke/xpin --state all --limit 100`; pickup tree: `node ~/.config/alma/skills/dev-flow/scripts/pickup.mjs '#1' --root .`
- Binding check: `node ~/.config/alma/skills/dev-init/scripts/init.mjs check --root . --lang zh --platform github --repo fanyeke/xpin --remote origin --base main`
- Planned local ASR check once audio exists: `whisper-cli -m ~/.cache/whisper/ggml-large-v3-turbo.bin -f <16k-mono.wav> -l zh -otxt -osrt -of <out>` (verified 2026-12-29 on the owner's Mac).

## Delivery

- Tracker and remote: GitHub Issues + PRs on `fanyeke/xpin` (private). For v0.1.x the owner authorized: pushing feature branches, opening PRs, issue writes and comments. Merge, release and any other external write still need explicit authorization per action. PRs stay open until the owner reviews.
- Every version: one issue, one branch, one PR; strict TDD (failing behavior test first); `scripts/ci.sh` green before pushing.
- Parallel writers use OVNFS via `dev-workspace` (`ovnfs new /Users/Admin/project/xpin --rev <sha> --name <writer>`), with disjoint path ownership.
- Runtime data (`data/`), secrets (`.env.local`) and build products are never committed.

<!-- dev-init:start -->
## Project guidance
- Use the Alma Skill tool for `dev-mode` and `dev-stage`. Resolve references from the Skill Directory. Prefer OVNFS via `dev-workspace`. Use `dev-dispatch` for authorized Alma Task roles (scout, research, task, test, verify, review).
- Use Ego as the only browser and concise Markdown by default. Require explicit user authorization separately for push, MR/PR, tracker writes, merge, deployment and any other external write.

- For purpose and setup, start with [README.md](README.md).
- When planning, implementing or reviewing a change, each contributor checks [recent lessons](LESSONS.md) and the applicable [engineering standards](docs/code-standards.md).
- When an earlier choice constrains the work, consult the relevant implemented [decision notes](.agents/notes/README.md). Treat proposals as open and archives as history.
- Exclude `.agents/scratch/` from routine searches, implementation, review and durable links. Temporary research carries no requirements or decision authority.
- During intake, reproduce the symptom and agree on examples. At implementation, trace the cause. For deterministic changes, start with a failing behavior test, verify the fix and check a nearby case that should remain unchanged.
- For independent work, give each agent the project root, its scope and a check it can run. The lead verifies the combined result.
- Run project checks from the documented directory. After changing guidance or before pushing, run `node .agents/scripts/verify-docs.mjs` from the root ([validator](.agents/scripts/verify-docs.mjs)). Report actual results and remaining gaps.
<!-- dev-init:end -->
