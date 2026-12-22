---
name: rbmqa-fixtures
description: Internal step of the /rbmqa pipeline (not a user command). Runs from rbmqa-run after the product URLs are checked. Finds tests marked test.fixme because a fixture, helper or page object is missing, writes what is missing in the Playwright repo's own style (updating an existing file only by adding lines), rewrites those tests to use it, proves it with a real run on the pasted product, and repairs or hands over what does not work.
argument-hint: <module>
user-invocable: false
---

# Fix blocked tests: $ARGUMENTS

`<module>` = `$ARGUMENTS`. Called by `rbmqa-run` step 4b, **after** every product URL has been checked and **before** the main run. It needs: `<repoDir>` (the Playwright repo), `<workDir>` (the folder the pipeline was started in), the first site that will actually be run (its `<envKey>` and `<envArgs>`) and that site's first product path (all from `rbmqa-run` steps 3–5), and `<appDir>` if it is known. The module lock is already held by the caller.

**Why it exists.** The test writers may not create fixtures, helpers or page objects (`rbmqa-conventions` section 7), so they mark a test `test.fixme` when one is missing. This is the one step allowed to create them — and it proves they work before the main run.

**What it may change in `<repoDir>`** — enforced by `verify-additive-diff.js`, not by your judgement:

| What | Rule |
|---|---|
| New fixture, helper or page object | a new `.ts` file under `tests/`, `helpers/` or `pages/` |
| An existing file of those folders | only after it is *declared*, and then only by **adding** lines — no existing line may change or go |
| The module's own spec files `tests/<module>/` | may be rewritten (that is the point of step 3) |
| `tests/fixtures.ts` and every file it imports (recording, failure reports, auth profile, endpoint routing) | **never** — shared by every spec |
| Anything else, and anything the developer already had uncommitted | untouched |

Never edit the app repo (this step does not have the `data-testid` permission). Never stage, commit, branch, stash, reset, clean, checkout or push. Never use `test.fixme` for "the product might not have X" (`rbmqa-conventions` section 8).

---

## 0. Find the blocked tests

```bash
node ~/.claude/skills/rbmqa-fixtures/scan.js <repoDir> <module>
```
It prints `blocked`: every `test.fixme` tagged `[fixture]`, `[mock]` or `[flag]`, plus every older **untagged** one (`form: "legacy"`: a title and an empty body, written before tags existed — read its reason and decide yourself). `others` counts `[page]`, `[unclear]` and `[env]` tests: those are not fixture problems; leave them alone.

If `blocked` is empty: say nothing, write nothing, and return to `rbmqa-run`. Otherwise tell the developer: "`<n>` test(s) are blocked by something missing in the Playwright repo — building it before the run."

## 1. List what is needed

For each blocked test read: its reason (what is missing, which scenario line needs it), its scenario in `scenarios/<module>.json` (`given`/`when`/`then` and `source`), and the app code the scenario points to (`<appDir>/src`; if `<appDir>` is unknown and you need the app, follow `~/.claude/skills/rbmqa/app-repo.md`). Merge tests that share a need. Each **need** is one of: a **fixture**, a **helper**, a **page object** — name it, say what it must do, and list the tests that use it. Decide each need's kind from what is missing, then work out what to write:

- **Mock** (stub one of our own API calls). Find the operation the scenario's component sends — the app's GraphQL client sends the header `x-operation: <Name>` (confirm with `grep -rn "x-operation" <appDir>/src`). Learn the **real response shape** from, in this order: (1) a probe of the real call (below), (2) the app's own mock data (in `estore-ui`: `src/mocks`, `src/mockData`), (3) the API schema. To simulate an error, read how the app's own error handling decides something is an error and send exactly that. Only calls the **browser** makes can be stubbed; if the data arrives inside the server-rendered page, it cannot be mocked — see *cannot be built* below.
- **Flag.** Use an existing flag helper first (open it: `setFeatureFlag` only reaches flags the app reads from a cookie). For other flags read how the app evaluates the flag. A flag evaluated on the server or by a service the browser cannot override cannot be forced — see *cannot be built*.
- **Helper or page object** (open a detail, reach a state). Read the app markup and the test ids that exist (`grep -rn 'data-testid' <appDir>/src`); locate elements by those ids, else by role or label. If an element has neither, you cannot locate it — *cannot be built* (the developer must add a test id: you may not).
- **Session or state fixture.** Read the existing fixtures and helpers that build sessions (`helpers/csr.ts`, `helpers/intents/`, …) and build on them.

Product data is **not your concern**: the developer pastes products that suit what is being tested. Use the pasted product (`process.env.RBMQA_PRODUCT_PATH`), never search for another.

**Probe of the real response** (mocks only). Write a throwaway `tests/<module>/_rbmqa-probe.spec.ts`:
```ts
import { test } from '../fixtures';
import * as fs from 'fs';

// TEMPORARY — written by rbmqa-fixtures to capture the real response of one operation; deleted right after the run.
test('[PROBE] capture the real <Operation> response', async ({ page }) => {
  const seen = page.waitForResponse((r) => r.request().headers()['x-operation'] === '<Operation>');   // listener BEFORE the trigger
  await page.goto(process.env.RBMQA_PRODUCT_PATH ?? '/');
  // <the scenario's `when` steps that make the app call it>
  const res = await seen;
  fs.writeFileSync(process.env.RBMQA_PROBE_OUT!, JSON.stringify({ url: res.url(), status: res.status(), body: await res.json() }, null, 2));
});
```
Run it exactly like the proof run in step 4 (same `<envArgs>`, product and settings, plus `RBMQA_PROBE_OUT=<workDir>/.results/<module>-fixtures/probe-<Operation>.json`, and `tests/<module>/_rbmqa-probe.spec.ts` in place of the folder), read the file, then **delete the probe spec immediately** (`rm` that one file, which you created). A probe that was left behind would be run as a test.

**Cannot be built.** If a need cannot be met (server-rendered data, a flag the browser cannot force, an element with no id/role/label), write nothing for it. Edit the blocked test's reason (a targeted edit of that one line) so it says exactly why and what the developer must change, keep its tag, and record the need as `cannot-build`. Do not guess a fixture that cannot work.

**A draft from an earlier run.** If a blocked test's reason says `Draft <file> failed its own check`, that file already exists and the developer was asked to finish it. Do not rewrite it. Read the fixture's name and signature from the file as it is now, rewrite the test to use it (step 3) and prove it (step 4). If it passes, the developer finished it. If it fails its own check again, it is outcome C again: leave the file alone and put the test back to `fixme` with the new error.

Print the need list as you go (one line per need).

## 2. Update an existing file, or create a new one

Per need, look for an existing file whose **job** covers it: a page object for the same page (`pages/pdp.page.ts` for something on the PDP), a helper module of the same feature, a fixtures file an earlier run created for this module, `tests/ordering-fixtures.ts` for ordering-only needs. Open it and decide:

- **It fits there** → *update* it (add lines only).
- **It does not** → *create* a new file in the matching folder. Never put module-specific code into a general-purpose shared file.

| Kind | New file | Name |
|---|---|---|
| fixture | `tests/<name>-fixtures.ts` | the module name without its `NN-` prefix (`18-swatch-zoom` → `swatch-zoom-fixtures.ts`). It **extends the base**: `import { test as base, expect } from './fixtures'` (or `./ordering-fixtures` if the specs already use it) and `export const test = base.extend<…>({…}); export { expect };`, exactly as `tests/ordering-fixtures.ts` does |
| helper | `helpers/<name>.ts` | flat, kebab-case, named for the feature |
| page object | `pages/<name>.page.ts` | named for the page |

**Same style.** Before writing, read 2–3 neighbouring files of the same folder and copy their imports, export style, naming, typing, comment style and how they receive `page`. Give every new file a short comment on what it is for. Do not reformat existing code.

**Self-check — every fixture you write records facts and throws only when it is certainly at fault.** The proof run depends on it. Mock template (adapt the names; use `route.fallback()`, never `route.continue()`, for calls you do not handle, so the repo's own endpoint routing still applies):
```ts
mockProductError: [async ({ page }, use, testInfo) => {
  let calls = 0, hits = 0;
  await page.route('**/graphql', async (route) => {
    calls++;
    if (route.request().headers()['x-operation'] !== 'ProductQuery') return route.fallback();
    hits++;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'forced failure' }] }) });
  });
  await use();
  testInfo.annotations.push({ type: 'fixture-check', description: `mockProductError: calls=${calls} hits=${hits}` });
  // throw ONLY when it is certainly the fixture's fault: the page did call the endpoint but no call matched,
  // or the test passed without the mock ever being used. calls=0 in a failed test is ambiguous (the test may have stopped early).
  if ((calls > 0 && hits === 0) || (testInfo.status === 'passed' && hits === 0)) {
    throw new Error(`[fixture-check] mockProductError: the page made ${calls} call(s) to the endpoint but none was ProductQuery`);
  }
}, { auto: false }],
```
A flag fixture reads back what it set (cookie or storage) right after setting it and throws `[fixture-check] <flag> did not read back as set` if it is not there. Helpers and page objects have no self-check: they are judged by where a failure points (step 4). Never write a check that throws just because a test failed.

**The guard.** Take the snapshot **before the first edit** and keep the state folder:
```bash
STATE=<workDir>/.results/<module>-fixtures
node ~/.claude/skills/rbmqa-fixtures/verify-additive-diff.js snapshot <repoDir> "$STATE"
(cd <repoDir> && npx tsc --noEmit > "$STATE/tsc-before.txt" 2>&1)     # the repo may already have type errors; remember them
node ~/.claude/skills/rbmqa-fixtures/verify-additive-diff.js declare <repoDir> "$STATE" <existing file to update> …   # BEFORE editing each one (it backs the file up)
```
A `REFUSED` line means you may not update that file: create a new one instead. Make the edits with the Edit and Write tools. Then:
```bash
node ~/.claude/skills/rbmqa-fixtures/verify-additive-diff.js check <repoDir> "$STATE" --module <module>
```
It prints `CREATED`, `UPDATED <file> +<n>`, `SPEC <file>` and ends `RESULT: PASS` or `FAIL`. On FAIL fix the cause named in each `VIOLATION` (re-add a line you removed; remove a file you made in the wrong place with `rm`), and check again. **Never** undo with `git checkout`, `git reset`, `git stash` or `git clean`. Keep the lists of created and updated files: they are the `--touched` files later.

Then type-check — only **new** type errors count (the repo may already have some; they are not yours):
```bash
(cd <repoDir> && npx tsc --noEmit > "$STATE/tsc-after.txt" 2>&1)
norm() { sed -E 's/\([0-9]+,[0-9]+\)//' "$1" | grep 'error TS' | sort; }
comm -13 <(norm "$STATE/tsc-before.txt") <(norm "$STATE/tsc-after.txt")
```
It must print nothing. Anything it prints is an error you introduced: fix it.

## 3. Rewrite the blocked tests

Load `rbmqa-conventions` and rewrite each blocked test as a real test from its scenario (arrange from `given`, one action for `when`, one assertion per `then` line, listeners before the action, no `waitForTimeout`). Keep its title (`[<ID>] …`), ID and tags exactly; replace the old `test.fixme` (legacy or tagged) completely. Import `test` and `expect` from the fixture file (`'../swatch-zoom-fixtures'`), never from `@playwright/test`, and use the new fixture, helper or page object. Do 3 tests or fewer yourself; for more, spawn one writer agent per need with `model: "sonnet"`, the standard writer prompt of `rbmqa-tests` step 4, and the new files' exact signatures. Writers edit only spec files in `tests/<module>/`.

Run the guard `check` again, then the type-check above again.

## 4. Prove it

Pick **one** test per need (the first of those that use it). Run just those on the first site that will be run, on its first product, in the same way as `rbmqa-run` step 5 — `<a>` is the attempt number, 1 for the first run:
```bash
cd <repoDir> && env <envArgs> PW_BASE_GREP='.' RBMQA_PRODUCT_PATH='<path of the first product>' PW_RECORD=all \
  PW_OUTPUT_DIR="<workDir>/.results/<module>-<envKey>-fixproof<a>-artifacts" \
  PLAYWRIGHT_JSON_OUTPUT_FILE="<workDir>/.results/<module>.fixproof<a>.json" \
  npx playwright test tests/<module>/ --grep '\[<ID1>\]|\[<ID2>\]' --headed --reporter=list,json --workers=1
```
Then classify (a non-zero exit code only means a test failed):
```bash
node ~/.claude/skills/rbmqa-fixtures/classify.js <workDir>/.results/<module>.fixproof<a>.json --repo <repoDir> --touched <every created and updated file, not the specs>
```
It gives each test an `outcome`, the failing `where`, and `facts` (the fixtures' `calls=… hits=…` lines). Act per need:

- **`passed`** → proven. The need's tests are real.
- **`skipped`** → the test is still marked fixme: step 3 missed it; fix and run again.
- **`fixture-check-failed`** — the fixture itself is certainly wrong. **The developer finishes it; do not repair it yourself.** Save what you wrote: `diff -u "$STATE/backup/<file>" "<repoDir>/<file>" >> "$STATE/<need>.patch"` for each updated file. Put updated files back: `node ~/.claude/skills/rbmqa-fixtures/verify-additive-diff.js restore <repoDir> "$STATE" <updated files of this need>`. Keep newly created files where they are as drafts. Put each test of the need back to `test.fixme(true, '[fixture] Draft <file> failed its own check: <message> — needed for: <line>. Engineer must finish <file>.')` with a targeted edit of that one test (copy the old block from the pre-step-3 text; do not restore a whole spec file, other tests in it may be proven). Record `draft-failed`.
- **`failed-in-new-code`** or **`failed`** — the fixture took effect (or could not be shown to be wrong) but the test failed. **You diagnose, and repair the fixture if it is at fault** — at most **2 repair attempts** per need. Read the evidence: the error and its call log; the page snapshot Playwright saved at the failure (`error-context.md` inside the `…-fixproof<a>-artifacts` folder); the recording; the `facts`; for a mock the probe of the real response. Decide:
  - *The fixture, helper or page object is at fault* → repair it. Typical causes — mock: the endpoint pattern never matches (`calls=0` although the failure is after the line that triggers the call), or the stubbed body does not have the real shape (compare with the probe; the console shows the app failing on it); flag: set too late (it must be set before the page loads) or the wrong cookie name or value; helper/page object: a locator or wait that does not match what the page snapshot shows. Fix only what the evidence shows.
  - *The fixture matches reality* (the page really lacks it; the product does not have the property; the app has a bug; the test's own assertion is wrong) → stop. **Do not touch the fixture.** The test stays as an ordinary test; the main run will report it Failing. Record `proven` with a note.
  - *You cannot tell* → treat it like an exhausted repair (below).

  **Repair rules:** edit only files you created or updated in this run (declared ones stay add-only: the guard `check` must PASS after every edit); never touch an assertion or the scenario's `then` lines; never invent a field, status or value that the real response does not have just to make a test pass; never switch to another product; no `test.fixme`. After each attempt run `check`, the type-check and the proof again (`<a>` + 1), and `classify`. Write down each attempt: what the evidence said, what you changed, the result.

  If the proof still fails after the second repair attempt and the evidence still points at your code, or you cannot tell: **keep the files and the real tests as they are** (nothing shows they are wrong, and the main run will show the failure with its recording), record the need as `unproven` with the list of attempts, and tell the developer.

## 5. Record and report

Write `<workDir>/.results/<module>.fixtures.json` (create the folder if needed; the coverage report reads it):
```json
{
  "module": "<module>",
  "ranAt": "<UTC timestamp>",
  "created": ["tests/swatch-zoom-fixtures.ts"],
  "updated": [{ "file": "pages/pdp.page.ts", "added": 12 }],
  "needs": [
    { "need": "mockProductError", "kind": "mock", "files": ["tests/swatch-zoom-fixtures.ts"], "tests": ["SWZ-003", "SWZ-004"],
      "outcome": "proven",
      "attempts": [{ "n": 1, "result": "failed", "diagnosis": "…", "change": "…" }],
      "error": null, "patch": null }
  ],
  "testsUsing": { "SWZ-003": ["tests/swatch-zoom-fixtures.ts"] }
}
```
`outcome` is `proven`, `unproven`, `draft-failed` or `cannot-build`. `testsUsing` lists, for every rewritten test, the files created or updated for it (the coverage report notes these tests as "uses new fixture"). Tell the developer, as one table:

| Need | Kind | File | Action | Result |
|---|---|---|---|---|
| `mockProductError` | mock | `tests/swatch-zoom-fixtures.ts` | created | ✅ proven on SWZ-003 |
| open a swatch detail | page object | `pages/pdp.page.ts` | updated (+12 lines) | ✅ proven on SWZ-012 |
| `forceFlagX` | flag | — | — | ⛔ cannot be built: the flag is evaluated on the server |
| `guestSession` | fixture | `tests/guest-fixtures.ts` | created (draft) | ❌ draft failed its own check — you finish it |

Then say: "These are **uncommitted** changes in `<repoDir>`: `git -C <repoDir> status`, `git -C <repoDir> diff` for the updates. I never stage, commit or push the Playwright repo. For each ❌ the patch and the draft are in `<workDir>/.results/<module>-fixtures/`." Return to `rbmqa-run`, which goes on with the main run.

---

## Hard rules

- The guard decides what is allowed, not you. Snapshot before the first edit; declare before editing an existing file; `check` after every change.
- A fixture failing its **own** check is the developer's to finish; a test that fails with the fixture working is a **Failing test**, not a fixture failure.
- Never bend a fixture so a test passes. A mock answers with what the real service answers.
- Never edit the app repo, `tests/fixtures.ts` or what it imports; never commit, stage, stash, reset or push.
