---
name: rbmqa-coverage
description: Internal step of the /rbmqa pipeline (not a user command). Generates a coverage report by comparing approved scenarios against test results. Shows what is covered, what failed, and what has no test yet.
argument-hint: <module>
user-invocable: false
---

# Coverage report: $ARGUMENTS

`<module>` = `$ARGUMENTS`.

If started on its own (not by `/rbmqa`), acquire the module lock first — see `~/.claude/skills/rbmqa/lock.md`.

---

## 1. Resolve Playwright repo path

Find the repo by searching for its `package.json` on this machine:
```bash
find ~ -name "package.json" -not -path "*/node_modules/*" -exec grep -l '"rh-playwright"' {} \; 2>/dev/null
```

**One result** → take the parent directory as `<repoDir>`.
**Multiple results** → show the list, ask the developer to pick one.
**No results** → stop: `"Playwright repo not found. Run /rbmqa for this module first — its test-writing step clones the repo."`

---

## 2. Load data

**Check the run details exist first:**
```bash
ls .results/<module>.meta.json
```
If missing, stop:
> "No results found for `<module>`. The tests have not been run yet — ask me to run them first."

That file lists one **run** per site tested (`runs[]`, each with `envKey`, `envName`, `envUrl`, `productUrls`, `passes[]` and `mergedFile`). A run with no `passes`, or whose `mergedFile` is missing, produced no results: report that site as "no results — the run failed to start" and carry on with the others. If **no** run has results, stop with the message above.

Then read:
- `scenarios/<module>.json` → the approved scenario list
- each run's `mergedFile` → one result per test for that site (the passes on the developer's 1st, 2nd, 3rd … product, already merged by `rbmqa-run`)
- `.results/<module>.meta.json` → the environment URL of each site. Never guess one that is not there.
- `<repoDir>/tests/<module>/` → all spec files, as a fallback for detecting `test.fixme` entries

Match each scenario ID to its entry in the merged file (`id`). Do the matching and the classification in step 3 **separately for every run** — the same scenario can pass on one site and fail on another.

Each merged test already has a `status`:
- `passed` → **Verified**. `productUrl` / `pass` say which product it passed on (`pass` 1 = the developer's first URL). `attempts` lists every product it was tried on.
- `failed`, `timedOut` or `interrupted` → **Failing**. Use `error` as the Note; if `attempts` has more than one entry add "failed on all `<n>` products".
- `fixme` → **Pending fixture**. `reason` is what an engineer must add — use it as the Note.
- `skipped` → **Skipped**.
Show the product only for scenarios whose `product` is `"any"` (the others do not use the pasted products).

Fallback, only if a scenario has no entry at all: scan the spec files for a `test(...)` whose title contains `[<ID>]` and whose body calls `test.fixme(true, '<reason>')`, and use that reason as **Pending fixture**; otherwise it is **No test**.

---

## 3. Classify every scenario

| Status | Meaning |
|---|---|
| ✅ **Verified** | Has a test, test passed |
| ❌ **Failing** | Has a test, test failed |
| ⚠️ **No test** | In `scenarios/<module>.json` but no matching test found (not written yet, or the developer chose to leave it out) |
| ⏭️ **Skipped** | Test exists but was skipped (`.skip`) |
| 🔧 **Pending fixture** | Test exists and is marked `test.fixme` — waiting for a fixture, helper, flag control or test id to be created by an engineer |

---

## 4. Print the coverage table

```
# Coverage report: <module>
Generated: <today's date>
Environment: <envUrl>

## Summary
**Passed X · Failed Y · Not executed Z** of N scenarios — "not executed" is Pending fixture + Skipped + No test.

| Metric | Count | % |
|---|---|---|
| Total scenarios | N | 100% |
| Verified (passing) | X | X% |
| Failing | Y | Y% |
| Pending fixture | P | P% |
| Skipped | W | W% |
| No test written | Z | Z% |

## By priority
| Priority | Total | Verified | Failing | Pending fixture | Skipped | No test |
|---|---|---|---|---|---|---|
| P1 | ... | ... | ... | ... | ... | ... |
| P2 | ... | ... | ... | ... | ... | ... |
| P3 | ... | ... | ... | ... | ... | ... |

## Scenario detail
| ID | Title | Priority | Status | Note | Evidence |
|---|---|---|---|---|---|
| CHK-001 | Customer completes checkout | P1 | ✅ Verified | 4.2s | [video](../.results/…/recording.webm) |
| CHK-002 | Checkout blocked on declined card | P2 | ✅ Verified | 2.1s | [video](../.results/…/recording.webm) |
| CHK-003 | Guest checkout | P2 | ❌ Failing | Locator not found | [video](../.results/…/recording.webm) · [screenshot](../.results/…/CHK-003-failure.jpg) |
| CHK-004 | Add to cart from wishlist | P2 | 🔧 Pending fixture | Missing: authenticated guest session | — |
| CHK-005 | Order history pagination | P3 | ⏭️ Skipped | — | — |
| CHK-006 | Save for later | P3 | ⚠️ No test | — | — |
```

**Evidence column:** take it from the merged file — every test that ran has a `video`, and a Failing one also has a `screenshot` (paths relative to the working folder). The report is saved in `reports/`, so prefix each link with `../`. Tests that did not run (Pending fixture, Skipped, No test) have none: write `—`. If a test that ran has no video, say so in the Note ("no recording — spec does not import from `../fixtures`").

**More than one site:** print a comparison table first, then the Summary, By priority and Scenario detail blocks once per site under a `## <envKey> — <envUrl>` heading, and replace the single `Environment:` line with one line per site:

```
## Comparison across sites
| ID | Title | Priority | intb | stg2 |
|---|---|---|---|---|
| CHK-001 | Customer completes checkout | P1 | ✅ | ✅ |
| CHK-003 | Guest checkout | P2 | ❌ | ✅ |
```
Use one icon per cell (✅ Verified, ❌ Failing, 🔧 Pending fixture, ⏭️ Skipped, ⚠️ No test, `—` no results for that site). A site with no results gets a heading saying so and no tables.

---

## 5. What is not covered

List every scenario with status **Failing**, **Pending fixture**, **Skipped**, or **No test** grouped by priority (with more than one site, name the site next to each gap):

> **P1 gaps (must fix):** none
> **P2 gaps:** CHK-003 failing (locator), CHK-004 pending fixture (authenticated guest session)
> **P3 gaps:** CHK-005 skipped, CHK-006 no test

### Engineer actions

If any scenario is **Pending fixture**, group them by the tag at the start of the reason (`[fixture]`, `[mock]`, `[flag]`, `[page]`, `[unclear]`, `[env]`; no tag → `[other]`) — this is the list of what has to be added before those tests can run:

| Tag | Scenarios | What must be added |
|---|---|---|
| `[fixture]` | CHK-002, CHK-007 | authenticated guest session |
| `[mock]` | VMC-005 | stub the GraphQL operation, response: error |
| `[flag]` | VMC-001 | force `feature-vm-coordinates` ON |
| `[unclear]` | CHK-009 | scenario author: what does "recently" mean? |

Say how many scenarios each tag blocks. `[unclear]` is for whoever wrote the scenarios, not an engineer; `[env]` means the tests were started outside `/rbmqa`.

---

## 6. Next steps

Based on the results, suggest the most important action:

- If any P1 is failing or missing (on any site) → "Fix P1 gaps before anything else."
- If P1 is green but P2 has failures → "Investigate P2 failures: `<ID>` — `<reason>`."
- If any are **Pending fixture** → "Engineer action required: add what the *Engineer actions* table lists (`[fixture]`, `[mock]`, `[flag]`, `[page]`). `[unclear]` ones need the scenario clarified first. Then ask me to write the tests again to complete those tests."
- If any are **Skipped** → "Investigate why these tests are skipped — they may be hiding failures."
- If all tested scenarios pass but some have no test → "Write missing tests: ask me to write the tests for `<module>`."
- If everything is green → "Full coverage. Nothing left to do for `<module>`."

Save the report to `reports/<module>-coverage.md`, then tell the developer exactly where everything is, as **full paths** — prefix the folder the pipeline was started in, `<workDir>` (run `pwd` if you do not have it):
> Coverage report: `<workDir>/reports/<module>-coverage.md`
> Videos and screenshots: `<workDir>/.results/<module>-<envKey>-p<k>-artifacts/` (a hidden folder — in Finder press ⌘⇧. to show it)
> Scenario table: `<workDir>/scenarios/<module>.md`
> Tests: `<repoDir>/tests/<module>/`
> Say "open the report" and I will open it (on macOS: `open '<workDir>/reports/<module>-coverage.md'`).

---

## 7. Lock

Follow `~/.claude/skills/rbmqa/lock.md`. If this skill was started on its own (not by `/rbmqa`), release the lock now that the report is saved; otherwise the master skill does it.
