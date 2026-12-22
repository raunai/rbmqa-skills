---
name: rbmqa-tests
description: Internal step of the /rbmqa pipeline (not a user command). Writes Playwright tests for approved scenarios using parallel writer agents — one agent per scenario group. Each writer follows rbmqa-conventions.
argument-hint: <module>
user-invocable: false
---

# Write tests: $ARGUMENTS

`<module>` = `$ARGUMENTS`.

---

## 0. Load conventions

Load the `rbmqa-conventions` skill now. Every rule in it applies to every test written and every instruction given to writers. Do this before reading any files.

---

## 1. Resolve Playwright repo path

Find the repo by searching for its `package.json` on this machine:
```bash
find ~ -name "package.json" -not -path "*/node_modules/*" -exec grep -l '"rh-playwright"' {} \; 2>/dev/null
```

**One result** → take the parent directory of that `package.json` as `<repoDir>`.

**Multiple results** → show the list to the developer and ask them to confirm which one to use. Wait for their answer before continuing.

**No results** → tell the developer:
> "Playwright repo not found on this machine. Cloning it now to `~/Desktop/playwright`..."

Then run:
```bash
git clone https://github.com/RHCommerceDev/playwright.git ~/Desktop/playwright
```
If the clone fails because `~/Desktop/playwright` already exists, another rbmqa session cloned it a moment ago — do not delete or re-clone. Wait a few seconds and repeat the search above instead.
After cloning, set `<repoDir>` to the result of:
```bash
echo $HOME/Desktop/playwright
```

**Always verify `<repoDir>` exists before continuing:**
```bash
ls <repoDir>
```
If this fails, stop:
> "`<repoDir>` does not exist. Clone may have failed — check the error above."

---

## 2. Load context — read once, share with all writers

Read the following from the Playwright repo. This is done once here and passed into every writer agent's prompt — writers do not read the repo themselves.

**From the repo:**
- `<repoDir>/tests/fixtures.ts` and `<repoDir>/tests/ordering-fixtures.ts` — read each one and extract: fixture name, what state it sets up, how to import it
- `<repoDir>/tests/<module>/` — existing spec files so writers do not duplicate
- `<repoDir>/playwright.config.ts` — extract base URL, timeout defaults, project names

**Module helper lookup — read once and add to context:**
Derive the helper filename from the module name by stripping the leading `NN-` prefix and looking for `helpers/<remainder>.ts`.
Example: module `16-od-pdp` → look for `helpers/od-pdp.ts`.

If the file exists, read it and extract:
- The `PRODUCTS` export — every named key (e.g. `primary`, `withVideo`, `inactive`) with its `id`, `path`, and a one-line capability note from the JSDoc comment above it
- The `ATC_CANDIDATES` export if present — pools and what they test
- The `T` export if present — testid selector constants
- The `COPY` export if present — UI copy regex constants
- Any navigation helpers (functions like `openOdPdp`) — name + what they do

If no matching helper file exists, note it and skip.

**From the scenarios:**
- `scenarios/<module>.json` — the approved scenarios to implement

Compile a **repo context summary** in this shape:

```
Available fixtures:
- loggedInUser  →  sets up an authenticated user session  (import from tests/fixtures)
- cartWithItem  →  adds one item to cart for a logged-in user  (import from tests/fixtures)

Module helper: helpers/od-pdp.ts
  PRODUCTS:
  - primary          → Santiago Teak Sofa (fabric + finish swatches, active)
  - withVideo        → Pavona Chaise (hero video)
  - inactive         → Marbella Teak Chair (isActive=false, "NO LONGER AVAILABLE")
  - finishOnly       → Byron Coffee Table (no fabric swatches)
  - noConfigurators  → Outdoor Stainless Steel Care Kit (single fixed SKU)
  - withKnownSwatch  → Byron Coffee Table with swatch ?swatch=40700049 pre-selected
  - bespokeFurniture → prod28080198 (customSize + isFurniture=true, RH BESPOKE FURNITURE banner)
  - coutureUpholstery→ prod16260021 (customSize + isUpholstery=true, RH COUTURE UPHOLSTERY banner)
  ... (list all)

  ATC_CANDIDATES:
  - inStock       → [prod32460089, prod32000125] — orderable, in-stock
  - backOrder     → [prod1677242, prod34520441, prod10720110] — back-order
  - swatchGated   → requires swatch selection before ATC enables
  - qtyCapSwitch  → [prod17030073] — has a low quantity cap

  Navigation helper:
  - openOdPdp(page, path) → navigates to path, dismisses overlays, waits for load
  - bootstrapAndOpenOdPdp(page, path) → full session bootstrap + openOdPdp

  Testid selectors (T):
  - T.qtySelector, T.qtyInput, T.qtyDecrease, T.qtyIncrease
  - T.priceDisplay, T.swatchTileAny, T.optionChip
  ... (list all T keys present)

  UI copy regexes (COPY):
  - COPY.addToCart, COPY.noLongerAvailable, COPY.keepShopping
  ... (list all COPY keys present)

Existing specs in tests/<module>/:
- checkout.happy.spec.ts  (contains: CHK-001, CHK-002)

Base URL: https://staging.rh.com
Default timeout: 30000ms
```

**Helper index — build it now and add it to the summary.** The writers only see what is passed to them, so a helper that is not listed here looks as if it does not exist (for example `setFeatureFlag` in `helpers/flags.ts`). List every exported helper in the repo, by file:
```bash
cd <repoDir> && for f in helpers/*.ts helpers/intents/*.ts; do [ -f "$f" ] || continue; n=$(grep -o -E "^export (async )?(function|const|class) [A-Za-z0-9_]+" "$f" | awk '{print $NF}' | tr '\n' ' '); [ -n "$n" ] && echo "$f: $n"; done
```
It is short (about 70 lines, roughly 2500 tokens). Also note in the summary whether the repo has a `mocks` fixture or a helper that stubs the app's own API (look for `page.route` / `context.route` in `helpers/` and `tests/fixtures.ts`).

This summary is what gets passed to every writer agent. If what a scenario needs is in none of the fixtures, the helper index or the module helper, it does not exist: the writer marks that test `test.fixme` with the matching tag (`rbmqa-conventions` section 8).

---

## 2b. Prepare test ids in the app (the only app edit allowed)

The tests locate elements with `getByTestId`, so the ids they use must really exist in the app. This step finds them — and adds the missing ones. It is the **only** place the pipeline may edit the app repo, and it may do exactly one thing: add `data-testid` attributes. Read `rbmqa-conventions` section 9 now; every rule there applies.

It runs here, once and in sequence, **before** the writers start — never inside a writer — so two writers can never edit the same component at once.

### 1. The app repo `<appDir>`

Use the `<appDir>` that `/rbmqa` resolved at the start of this conversation. If you were not given one (this skill was started on its own), find it now as described in `~/.claude/skills/rbmqa/app-repo.md`.

Check that it is the right one: every scenario in `scenarios/<module>.json` has a `source` list of app files (relative paths such as `src/modules/checkout/CheckoutPage.tsx`), and they should exist in `<appDir>` (`test -f <appDir>/<source file>`). If some do not, tell the developer which and ask whether `<appDir>` is correct.

If there is no app repo (the developer has none, or the scenarios have no `source`), nothing can be added or checked: skip steps 2–5 and go straight to step 6 with the cause "no app repo" (a missing test id is never a reason for `test.fixme`).

### 2. Safety checks — before touching anything

```bash
git -C <appDir> rev-parse --abbrev-ref HEAD
git -C <appDir> status --porcelain
```
- Tell the developer the branch and how many files already have uncommitted changes. **Those files must not be edited — ever.**
- If the branch is `develop`, `main`, `master` or starts with `release`, ask: "`<appDir>` is on `<branch>`. The test ids will be added there as **uncommitted** changes. Continue?" If the answer is no, add no ids: every element that needs one is **blocked** (cause: edits on `<branch>` declined) and step 6 asks what to do. You never switch branches yourself.
- Take the snapshot the guard compares against, and **keep the path it prints** (shell state does not persist between commands):
  ```bash
  BASE=$(mktemp) && node ~/.claude/skills/rbmqa-tests/verify-testid-diff.js snapshot <appDir> > "$BASE" && echo "$BASE"
  ```

### 3. Decide the id for every element — only for scenarios that still need a test

For each scenario that has no test yet (the list from the first paragraph of step 3), take the elements it must act on (`when`) and look at (`then.ui`). Locate each in the app source — start from the scenario's `source` files and follow the components they render. For each element:

1. **It already has a static `data-testid`** → count it: `grep -rn 'data-testid="<id>"' <appDir>/src | wc -l`. Exactly 1 → use it (status `existing`). More than 1 → it is not unique (`getByTestId` would match several elements and the conventions forbid `.first()`); treat it as having no usable id.
2. **No usable id** → add one if **all** of these hold: the element is native DOM (or a custom component that visibly forwards `data-testid`/props to the DOM); its file is a `.tsx`/`.jsx` under `src/`; the file has **no** uncommitted changes (not in `git status --porcelain`). Choose the id per the conventions and check it is free: `grep -rn 'data-testid="<id>"' <appDir>/src | wc -l` must be 0.
3. **Anything else** (file already modified, custom component that does not forward props, element built dynamically, no unique spot) → add nothing and mark the element **blocked**, with its cause. Step 6 deals with it. A missing test id is **never** a reason to mark a test `test.fixme`.

### 4. Make the edits — one insertion at a time

Use the Edit tool with the smallest possible change:
- Single-line tag → insert ` data-testid="<id>"` immediately after the tag name: `<button onClick={go}>` → `<button data-testid="a-go-button" onClick={go}>`.
- Multi-line tag → insert **one new line** with the same indentation as the neighbouring attributes, holding only `data-testid="<id>"`.

`old_string` and `new_string` must differ **only** by the inserted attribute. Compare them before each edit; if they differ by anything else, do not make the edit. Do not touch imports, formatting, whitespace or any other line, and do not run a formatter.

### 5. Verify — a script decides, not you

```bash
node ~/.claude/skills/rbmqa-tests/verify-testid-diff.js check <appDir> <BASE>
```
It prints `ADDED <id> <file>:<line>` for every insertion and ends with `RESULT: PASS` or `RESULT: FAIL`.
- **PASS** → keep the edits. If it printed a `NOTE syntax check SKIPPED …` line, tell the developer the edited files were not parsed and must be built or linted before committing.
- **FAIL** → undo the edits that caused it by reversing each one with the Edit tool (`new_string` back to `old_string`). **Never undo with `git checkout`, `git reset`, `git stash` or `git clean`** — they could destroy the developer's own uncommitted work. Run the check again until it passes (with nothing added it still passes). The ids whose edits were undone become **blocked** (cause: the guard rejected the edit — keep the violation text). If it still fails after undoing everything you did (for example `HEAD moved`, or a file that was already modified), stop: show the output, do not touch the app again, and tell the developer.

Never stage, commit, push, create branches or edit anything else in `<appDir>`.

### 6. Elements that could not get an id — ask the developer; never `test.fixme`

Adding the id is this step's job, so a missing id is **not** a reason to skip or `fixme` a test. If some elements are still blocked after steps 3–5, list each one with its cause:
- no app repo (none found, and the developer has none)
- the file already has uncommitted changes (name the file)
- the developer declined edits on `<branch>`
- a custom component that does not pass `data-testid` through (making it do so would be more than adding an attribute)
- an element built dynamically, or with no unique place for a static id
- the guard rejected the edit and it was undone (show the violation)

Then ask **once, for the whole list**:
1. **Fix it, then retry** — the developer resolves the cause (commits or stashes their changes in that file, gives the repo folder, approves the branch, or has an engineer change the component) and says "retry". Repeat steps 2–5 for the blocked elements only, **with a new snapshot** — their files may have changed.
2. **Continue with role/label locators** — the writers use `getByRole` / `getByLabel` / `getByPlaceholder` for those elements. A scenario whose element has no usable role or label is **not written**.
3. **Leave those scenarios out for now** — they are not written, and the coverage report shows them as **No test**.

Elements get status `none` only through option 2 or 3. If nothing is blocked, skip this step.

### 7. Build the allowed-ids list for the writers

One row per element: `<scenario ID> — <what the element is> — <id> — existing|added` for the elements that have an id, and `<scenario ID> — <what the element is> — NONE` for those left at `none` in step 6. This list goes into every writer's prompt (step 4). It is the only set of ids the tests may use. Scenarios the developer chose to leave out (option 3) are not given to the writers at all.

---

## 3. Group scenarios for parallel writing

**Only group scenarios that have no test yet.** For every scenario ID in `scenarios/<module>.json`, grep `<repoDir>/tests/<module>/` for `[<ID>]`. A scenario whose ID is already in a spec file is done — do not rewrite or duplicate it (this makes a re-run safe and lets you trigger this phase again after an interruption). Rewrite an existing test only if the developer explicitly asks for it.

If every scenario already has a test, say so, skip to steps 6 (summary) and 7 (state), and stop.

Group the remaining scenarios by feature area (look at their `source` files for natural boundaries).
Aim for 3–6 scenarios per group. If there are fewer than 4 scenarios total, use one group.

Example grouping for a checkout module:
- Group A: happy path scenarios (P1)
- Group B: validation and error scenarios (P2)
- Group C: edge cases and permissions (P3)

---

## 4. Spawn parallel writers

**Send all writer agents in a single message so they run concurrently.**

Spawn every writer with `model: "sonnet"` so it does not inherit a more expensive session model (e.g. Opus).

For each group, spawn one agent with these exact instructions:

> You are a Playwright test writer. Write tests ONLY for these scenarios: `<list of IDs and titles>`.
>
> FIRST: load the `rbmqa-conventions` skill. Every rule in it is mandatory.
>
> You have been given the following repo context — do not read the Playwright repo yourself, use only what is here:
>
> `<insert repo context summary from step 2>`
>
> Test ids you may use with `getByTestId` — **only these** (each exists in the app, or was just added to it):
>
> `<insert the allowed-ids list from step 2b, only the rows for this group's scenarios>`
>
> For an element marked NONE or missing from the list: use `getByRole` / `getByLabel` / `getByPlaceholder` as the conventions allow. If none is usable, **do not write that test** — report it as "not written: no usable locator for <element>". Never invent a locator, and never mark a test `test.fixme` because a test id is missing. **You must not edit the app repo, or any file outside `<repoDir>/tests/<module>/`.**
>
> Then:
> - Read `scenarios/<module>.json` for the full scenario details of your assigned scenarios.
> - Import `test` and `expect` from `'../fixtures'` — never from `@playwright/test` (that would leave the run with no recording and no failure screenshot).
> - One test per scenario. Title = `[<ID>] <scenario title>`.
> - Product: a scenario whose `product` is `"any"` opens the product from `process.env.RBMQA_PRODUCT_PATH`, exactly as `rbmqa-conventions` section 2 shows (it is the product the developer pastes when the tests run — the developer picks products that suit what is being tested, so never `fixme` a test because it needs a product with some property). An older scenario that still names a catalog key uses that catalog entry. Never hardcode a product URL or ID.
> - Tags copied exactly from the scenario — never add, remove or invent tags.
> - Write to `<repoDir>/tests/<module>/<module>.<feature>.spec.ts`. Add to an existing file if one covers the feature.
> - Mark a test `test.fixme` **only** for the reasons in `rbmqa-conventions` section 8, written as `test('[<ID>] <title>', async ({ page }) => { test.fixme(true, '[<tag>] <what is missing> — needed for: <the line>. <what must be added>.'); });` with the matching tag (`[fixture]`, `[mock]`, `[flag]`, `[page]`, `[unclear]`). The reason string is shown in the run results and grouped by tag in the coverage report, so name precisely what must be added. Check the fixtures, the helper index and the module helper first — and open a helper named in the index if it might do the job. **Never mark a test `test.fixme` because it might fail**: write it, and let a failure show as Failing. Never use `test.todo`.
>
> When done, report: scenarios written (ID list), scenarios marked `test.fixme` (ID + tag + what is missing).

---

## 5. Collect and verify

Wait for all writers to finish.

Compile their reports:
- Written: all IDs that have a working test
- Marked `test.fixme`: all IDs with the tag and reason, grouped by tag
- Not written: IDs a writer reported as "no usable locator", plus any ID that still has no `[<ID>]` in `tests/<module>/` (a writer failed — retry that group once, then list it)

Run a TypeScript check inside the Playwright repo:
```bash
cd <repoDir> && npx tsc --noEmit
```
If it fails, send the exact error lines to the writer that owns the affected file and ask it to fix them. One retry per writer.

Then check that no spec imports `test` or `expect` straight from `@playwright/test` (those runs would leave no recording and no failure screenshot):
```bash
grep -n -E "import \{[^}]*\b(test|expect)\b[^}]*\} from '@playwright/test'" <repoDir>/tests/<module>/*.spec.ts
```
It must print nothing. If it prints a line, send it to the writer that owns the file to change it to `from '../fixtures'` (one retry).

---

## 6. Summary

Print a table:

| ID | Title | Status | File |
|---|---|---|---|
| CHK-001 | Customer completes checkout | ✓ written | tests/checkout/checkout.happy.spec.ts |
| CHK-003 | Guest checkout | 🔧 fixme — no fixture for an authenticated guest session | tests/checkout/checkout.happy.spec.ts |
| CHK-009 | Promo banner can be closed | ✗ not written — no usable locator for the banner's close control (developer chose "continue with role/label") | — |

If any test is marked `test.fixme`, group them by tag — this is the list of what has to be added before they can run. Tests tagged `[fixture]`, `[mock]` or `[flag]` are built automatically by the `rbmqa-fixtures` step of the run phase (after the product URLs are checked), which also proves them with a real run; say so:

| Tag | Scenarios | What must be added |
|---|---|---|
| `[fixture]` | CHK-002, CHK-007 | authenticated guest session |
| `[flag]` | VMC-001 | force `feature-vm-coordinates` ON |

If step 2b added any test ids, print them too:

| Test id | Element | Where |
|---|---|---|
| `checkout-guest-toggle` | Guest checkout toggle | src/modules/checkout/CheckoutPage.tsx:212 |

and tell the developer: "These are **uncommitted** changes in `<appDir>` (branch `<branch>`). Review them with `git -C <appDir> diff`, then commit them yourself under your ticket — I never stage, commit or push the app repo." Also tell them: "These ids exist only in your local source. An environment runs *deployed* code, so tests that use them will fail with 'locator not found' on every environment except `local` (the local dev server) until the change is committed, merged and deployed there." If the guard reported a skipped syntax check, repeat that warning here.

---

## 7. Lock

Follow `~/.claude/skills/rbmqa/lock.md`.
- Standalone start (not from `/rbmqa`): acquire the module lock first.
- Release the lock only if this skill acquired it.

Then stop. The next step is running the tests.
