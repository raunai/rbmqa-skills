---
name: rbmqa-tests
description: Writes Playwright tests for approved scenarios using parallel writer agents — one agent per scenario group. Each writer follows rbmqa-conventions.
argument-hint: <module>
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

This summary is what gets passed to every writer agent. If a fixture or helper the scenario needs is not in this list, the writer will mark that test `test.todo`.

---

## 3. Group scenarios for parallel writing

Group the scenarios by feature area (look at their `source` files for natural boundaries).
Aim for 3–6 scenarios per group. If there are fewer than 4 scenarios total, use one group.

Example grouping for a checkout module:
- Group A: happy path scenarios (P1)
- Group B: validation and error scenarios (P2)
- Group C: edge cases and permissions (P3)

---

## 4. Spawn parallel writers

**Send all writer agents in a single message so they run concurrently.**

For each group, spawn one agent with these exact instructions:

> You are a Playwright test writer. Write tests ONLY for these scenarios: `<list of IDs and titles>`.
>
> FIRST: load the `rbmqa-conventions` skill. Every rule in it is mandatory.
>
> You have been given the following repo context — do not read the Playwright repo yourself, use only what is here:
>
> `<insert repo context summary from step 2>`
>
> Then:
> - Read `scenarios/<module>.json` for the full scenario details of your assigned scenarios.
> - One test per scenario. Title = `[<ID>] <scenario title>`.
> - Tags copied exactly from the scenario — never add, remove or invent tags.
> - Write to `<repoDir>/tests/<module>/<module>.<feature>.spec.ts`. Add to an existing file if one covers the feature.
> - If a fixture or test id you need is not in the repo context: mark the test `test.todo` with a comment naming exactly what is missing.
>
> When done, report: scenarios written (ID list), scenarios marked todo (ID + what is missing).

---

## 5. Collect and verify

Wait for all writers to finish.

Compile their reports:
- Written: all IDs that have a test
- Skipped: all IDs with the reason

Run a TypeScript check inside the Playwright repo:
```bash
cd <repoDir> && npx tsc --noEmit
```
If it fails, send the exact error lines to the writer that owns the affected file and ask it to fix them. One retry per writer.

---

## 6. Summary

Print a table:

| ID | Title | Status | File |
|---|---|---|---|
| CHK-001 | Customer completes checkout | ✓ written | tests/checkout/checkout.happy.spec.ts |
| CHK-003 | Guest checkout | ✗ skipped — CheckoutPage missing `guestToggle` test id | — |

Then stop. The next step is `/rbmqa-run <module>`.
