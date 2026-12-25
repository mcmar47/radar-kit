# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) and other AI coding agents when
working with code in this repository. `AGENTS.md` is a symlink to this file — one copy, so they
can't drift.

## What this repo is

Shared plugin code for `event-watch`, `job-radar`, `release-radar`, `feed-radar` (and, via
`radar-kit/markStore` and friends, `shelf`) — a handful of opencode-driven digest agents that
share the same overall
shape (search/triage, dedup against a JSON store, render+send an HTML/text digest, update the
store) but track different domains. This package factors out what was actually identical or
same-shaped across their `.opencode/plugins/` files and interest-servers. See README.md for the
full "why this exists" case history — it's driven by specific bugs that had to be fixed by hand
more than once across the sibling repos, not by "these look similar."

## Commands

- **Test:** `npm test` (runs `node --test`). `test/radar-kit.test.js` (digest
  render/validate, key normalization, HTML escaping, MIME header injection),
  `test/interest-server.test.js` (mark store + its `{ at, via }` shape, request shell,
  calibration join and its recency ordering, one-click route + its `onMarked` hook),
  `test/scorecard.test.js` (the digest-footer scorecard and the run log),
  `test/atomic-write.test.js` (the atomic-write / corrupt-store plumbing),
  `test/research-desk.test.js` (`readPendingResearchAnswer` + `renderDigestContent`'s
  extra-section handling), and
  `test/mark-rate.test.js` (the fleet mark-rate report, its once-a-week
  disk-reading section + state-file gate, and `combineExtraSections`), and
  `test/ntfy.test.js` (the C4 push channel: topic-file read, the POST +
  header-injection guard, the "exactly one imminent item" filter, the
  `continuum://` deep link), and
  `test/continuum-push.test.js` (`sendContinuumPush`'s best-effort POST +
  header-injection guard, and `buildSummary`'s per-radar wording), and
  `test/quality-lab.test.js` (`buildRadarQuality`'s duplicate-key and
  staleness detection, per-group suppression below the minimum denominator,
  and `buildQualityLabReport`'s fleet rollup), and
  `test/cost-lab.test.js` (`buildAgentCost`'s trailing-7-day bucketing and
  last-7d/30d/all-time totals, and `buildCostLabReport`'s fleet rollup and
  rendered chart), and
  `test/concurrency.test.js` (per-path write serialization in `writeFileAtomic`, no lost
  updates across concurrent `markStore.set`/`setMany`, and the SMTP send's password-free
  error labels and idle timeout), `test/review-fixes.test.js` (2026-10 review fixes: 30h Research Desk window, safe serendipity
  links, ENOENT-only section readers, ASCII ntfy headers, local dates, the send-once guard), `test/near-duplicate.test.js` (`makeNearDuplicateFn`, check_dedup's optional reworded-title match, pinned to real event-watch pairs), and `test/seen-store.test.js` (`readStagedItems` /
  `appendSeenItems` / `createSeenRecorder` — recording sent items from the staging file, not
  from the model's retyped arguments). The
  interest-server tests are written to fail against the pre-fix
  behavior of real bugs found on the Pi, so they double as regression tests for incidents, not
  just spec coverage.
- No build/lint step. CI (`.github/workflows/test.yml`) runs the suite on Node 20/22/24 on every
  push, and separately asserts that `npm install radar-kit` alone pulls exactly one package and
  that every non-plugin `exports` subpath imports cleanly without `@opencode-ai/plugin`.

## Architecture

- **`index.js`** and `src/*.js` — the shared modules. `exports` in `package.json` defines several
  subpaths (`.`, `./server`, `./markStore`, `./atomicWrite`, `./seenStore`, `./calibration`, `./scorecard`, `./qualityLab`, `./costLab`, `./gmail`, `./ntfy`, `./continuumPush`, `./health`,
  `./oneClickMark`, `./reviewedRoute`, `./runRoute`, `./markServer`).
- **`src/markServer.js`** (`./markServer`) — `createMarkServer`, a radar's whole interest-server
  from one declaration (stores, one-click GET, the POST toggles or feed-radar's single
  `/api/mark`, reviewed, health, run). The four original radars' servers are now this. Its
  request/response shapes are pinned by `test/mark-server.test.js` to what the pages and the
  Continuum app send, so change them only together with every client.
- **`src/runRoute.js`** (`./runRoute`) — `POST /api/run`, which starts a radar's systemd run now:
  JSON-only, 409 while running, 429 within 30 minutes.
- **`scripts/agent-run.sh`** — the agents' run wrappers `source` this (from their
  `.opencode/node_modules/radar-kit/`) for the shared plumbing: init, pull, command-file parsing,
  cost logging, the timeout, the completion guards, the heartbeat, and the retry loop. A change
  here reaches every agent on its next run after `update-radar-kit.sh`, so run
  `test/agent-run.test.js` and keep functions backward compatible.
  `rk_require_limits` refuses to start an agent that still has a shell or can write files; `rk_commit`
  commits a run's output, so no agent needs git. See fleet-docs/RADAR-PERMISSIONS-PLAN.md.
- **Keep `markStore.js`, `interestServer.js`, `seenStore.js`, `calibration.js`, `scorecard.js`, `qualityLab.js`, `costLab.js`, `gmail.js`,
  `ntfy.js`, `continuumPush.js`, `healthRoute.js`, `oneClickMark.js`, `reviewedRoute.js`, `runRoute.js`, `markServer.js` and `atomicWrite.js` free of any
  import that reaches `@opencode-ai/plugin`** — that peer dependency is optional specifically so a
  bare interest-server (no opencode involved at all) can `npm install radar-kit` and pull exactly
  one package. Reintroducing that import path defeats the reason this package is usable from
  `server/package.json` in the first place. (`markRate.js`, `markRateSection.js`,
  `combineExtraSections.js` and `highlight.js` are also plugin-free but reached only through the
  barrel, so they carry no subpath obligation — the CI check enumerates the subpaths above.)
  `continuumPush.js` (`./continuumPush`) is the sibling of `ntfy.js`: the second
  in-app-notification channel, a best-effort POST to the `continuum-push` service on the Pi
  (127.0.0.1:8031) with one per-radar summary banner per digest run. Wired into
  `createSendDigestEmailTool` via its `continuumPush: { noun, ... }` option, alongside the
  existing `push`/pickHighlight ntfy channel.
  Since 1.17.0 `sendContinuumPush` ALSO posts every push to ntfy on a third, dedicated topic
  (`~/.config/pi-ops/ntfy-digest-topic`, no file = no-op), because the Continuum app may not be
  installed and APNs answers 200 for stale tokens. Titles are forced to ASCII; `clickUrl`
  (http only) is the ntfy tap target.
  Since 1.18.0 `ntfy.js` exports `asciiTitle` and applies it to its own Title/Tags headers too;
  `send_digest_email` writes `<staging>.sending` just before the SMTP body (`sendGuard.js`,
  `smtpSubmit`'s `onBeforeData`) and refuses a second send of the same staging content while
  it exists ("send outcome unknown, not retrying"); `localDateString` (`src/localDate.js`) is
  the Pi-local "today" for the digest date and `soleImminentItem`'s default.
- **`src/calibration.js`** joins a repo's star/reject mark file back to its records file by
  `keyFields`, which must match what that repo's interest-server writes or the join silently finds
  nothing. See README's table for all four repos' `keyFields`. Every repo is now wired up;
  `job-radar` was the last, on 2026-09-02.
- **`src/reviewedRoute.js`** — `POST /api/reviewed`, backed by its own single-store `createMarkStore`
  instance (`reviewed.json`, non-exclusive, separate from interested/ignored). The Continuum iOS app's
  "seen in the Inbox" set, given a home on the Pi so it survives a phone reinstall. **The agents never
  read it** — `calibration.js` still joins only interested/ignored, so this is not a training signal.
  Three body shapes: one item, a batch, and `{ clear: true }` (which uses `createMarkStore().clear()`).
- **Consumers pin `@opencode-ai/plugin`** in their own gitignored `.opencode/package.json` to
  whatever opencode version that machine has installed (see README's "Using this in a repo").
  Reinstalling `radar-kit` without checking that pin against the Pi's actual `opencode --version`
  is a known way to end up with a mismatched plugin API at runtime.

## Radar Forge (`forge/`)

`forge/create-radar.js` scaffolds a new radar repo — implements FUTURE-PROJECTS.md #9.
Run by hand on the Mac (`node forge/create-radar.js --help`); never scheduled, never
deployed, never touched by `update-radar-kit.sh` below. See `forge/README.md` for what it
generates fully-working vs. leaves as a TODO, and why (the short version: two real
archetypes exist — server-backed like serendipity-radar, static-board like prize-radar —
and the generator supports both rather than forcing one; the mark-key module is the one
part every generated radar must ship as exported code, per #9's own restraint).

## Deploying a change

Editing this repo does not by itself update anything — `pi-ops/update-radar-kit.sh`
(run over ssh, `~/Projects/pi-ops/update-radar-kit.sh` on the Pi) installs the new version into
every consuming directory and then **restarts the long-running interest-servers**, since they
hold the old module in memory and a reinstall alone does not ship a fix to them. Run
`update-radar-kit.sh --describe` for the current list of directories and services (deliberately
not restated here — the counts kept drifting). The deploy flow is: push this repo, then run that
script over ssh — it does not pull the consumer repos themselves.

## Scheduling lives on the Pi — never on the Mac

The Pi (`continuum`) is the canonical and only home for scheduled agent runs.
When working in this repo, never:

- register a macOS **LaunchAgent** or drop a `.plist` into `~/Library/LaunchAgents`
- `launchctl load` / `launchctl bootstrap` any `.plist`
- add a `cron`, `at`, or other login/startup item on the Mac
- wire a `run-*-opencode.sh` wrapper (or any agent run) into a local scheduler

The `launchd/` directories and `.plist` files in the agent repos are dead
history, kept for reference only — the Pi's systemd timers are what actually
run. If something needs scheduling, add a systemd unit + timer under `pi-ops`
and deploy it to the Pi. See `pi-ops/FLEET.md`.
