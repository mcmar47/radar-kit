#!/usr/bin/env node
// Called by each digest agent's run wrapper to put a dollar figure in the
// scorecard footer. Two modes:
//
//   run-cost.js read
//       Print the inference key's lifetime USD usage (one number) to
//       stdout. The wrapper captures this before AND after the opencode run.
//
//   run-cost.js record <runsFile> <usageBefore> <runStartIso>
//       Read usage again (that's "after"), and write `after - before` onto
//       the run log via recordRunCost(). <runsFile> is the same
//       logs/digest-runs.json send_digest_email appends to.
//
// Which key: prefers $OPENROUTER_API_KEY when the caller's environment sets
// one, falling back to opencode's own auth store otherwise. The opencode
// digest wrappers never export OPENROUTER_API_KEY, so this is a no-op for
// them; shelf's and resale-radar's vision scripts (recognize-photos.js /
// recognize-spines.js) call OpenRouter directly with their own key from
// ~/.config/{shelf,resale-radar}/env, a DIFFERENT key from opencode's — for
// those, reading opencode's idle key would measure the wrong account
// entirely. See openrouterCost.js's header comment for why the delta trick
// needs "nothing else spends on this key during the run" to hold.
//
// Every failure path exits 0 with a message on stderr: a cost figure is a
// nice-to-have on the footer and must never turn a delivered digest into a
// failed run. The wrapper also guards the call with `|| true`.

import path from "node:path"
import { readFile } from "node:fs/promises"
import { writeFileAtomic } from "../src/atomicWrite.js"
import { readOpencodeKey, keyUsage, settledUsage } from "../src/openrouterCost.js"
import { recordRunCost } from "../src/scorecard.js"

async function resolveKey() {
  const envKey = process.env.OPENROUTER_API_KEY
  if (typeof envKey === "string" && envKey.length > 0) return envKey
  return readOpencodeKey()
}

async function currentUsage() {
  const key = await resolveKey()
  if (!key) {
    process.stderr.write("run-cost: no OpenRouter key in env or opencode's auth store — skipping\n")
    return null
  }
  try {
    return await keyUsage(key)
  } catch (err) {
    process.stderr.write(`run-cost: could not read OpenRouter usage (${err.message}) — skipping\n`)
    return null
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"))
  } catch (err) {
    if (err.code === "ENOENT") return fallback
    throw err
  }
}

const [mode, runsFile, usageBefore, runStartIso] = process.argv.slice(2)

if (mode === "read") {
  const usage = await currentUsage()
  if (usage === null) process.exit(0)
  process.stdout.write(String(usage))
  process.exit(0)
}

if (mode === "record") {
  if (!runsFile) {
    process.stderr.write("run-cost: record needs <runsFile> — skipping\n")
    process.exit(0)
  }
  const before = Number(usageBefore)
  if (!Number.isFinite(before)) {
    process.stderr.write("run-cost: usageBefore was not a number — skipping\n")
    process.exit(0)
  }
  // OpenRouter's counter trails a run's last calls by a few seconds, so wait for
  // it to settle rather than taking the first number (see settledUsage).
  // RUN_COST_NO_SETTLE=1 skips the wait (tests, manual debugging).
  const after = process.env.RUN_COST_NO_SETTLE === "1"
    ? await currentUsage()
    : await settledUsage(currentUsage)
  if (after === null) process.exit(0)

  const cost = after - before
  // <= 0 means we couldn't measure it — usually OpenRouter's usage total
  // hadn't caught up with the run's last generation when we sampled "after".
  // A real run is never free; writing "$0.00 last run" would just mislead.
  // The spend isn't lost: it lands in the next run's "before".
  if (!Number.isFinite(cost) || cost <= 0) {
    process.stderr.write(
      `run-cost: usage delta ${cost} — not measurable this run (before=${before}, after=${after}), skipping\n`
    )
    process.exit(0)
  }
  try {
    const runs = await readJson(runsFile, [])
    const next = recordRunCost(runs, cost, runStartIso)
    await writeFileAtomic(
      path.resolve(runsFile),
      JSON.stringify(next, null, 2) + "\n",
      { ensureDir: true }
    )
    process.stderr.write(`run-cost: recorded $${cost.toFixed(4)} for this run\n`)
  } catch (err) {
    process.stderr.write(`run-cost: could not update ${runsFile} (${err.message}) — skipping\n`)
  }
  process.exit(0)
}

process.stderr.write("usage: run-cost.js read | run-cost.js record <runsFile> <usageBefore> <runStartIso>\n")
process.exit(0)
