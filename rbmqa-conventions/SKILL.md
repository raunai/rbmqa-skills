---
name: rbmqa-conventions
description: Internal rules for the /rbmqa pipeline (not a user command). Hard rules every Playwright test written by rbmqa must follow. Load this before writing or reviewing any test. These rules are non-negotiable and checked automatically.
user-invocable: false
---

# rbmqa Playwright conventions

These rules apply to every test written in this pipeline. They are not suggestions.

---

## 0. Playwright repo context

The orchestrator (`rbmqa-tests`) has already read the Playwright repo and passed you the following context in your prompt:
- Available fixtures and what state each one sets up
- Available helpers and utilities
- Existing spec files for this module
- Base URL and config from `playwright.config.ts`

**Do not go searching the repo.** Use what was passed to you: the fixtures, the module helper, the **helper index** (every exported helper in the repo, listed by file) and the allowed test ids. You may open a helper file that is **named in the index**, read-only, to learn an exact signature — nothing else. If what a scenario needs is in none of those, it does not exist: apply section 8.

You are also given the **list of test ids you may use** (prepared by `rbmqa-tests` step 2b). Use only those with `getByTestId`. **You must never edit the app repo** — the only app edit the pipeline may make is adding `data-testid` attributes, it is done by the test-id step and not by you (see section 9).

---

## 1. How to read a scenario

Each scenario in `scenarios/<module>.json` has three parts that map directly to test sections:

| Scenario field | Maps to | What to do |
|---|---|---|
| `given` | **Arrange** | Set up the pre-condition state |
| `when` | **Act** | Perform the one user action |
| `then.ui` | **Assert** | Visible element assertions |
| `then.api` | **Assert** | Network call assertions |
| `then.state` | **Assert** | Follow-up data/state assertions |

Read all fields before writing a single line. The scenario is the spec — the test is its translation.

---

## 2. Arrange — setting up given state

`given` describes the state the user is in before they act. Your job is to produce that state using the fastest, most reliable method.

**Rule: always look for a fixture first.**
Check the fixtures listed in the repo context. If a fixture exists for the given state (e.g. `loggedInUser`, `cartWithItem`), use it — do not recreate it.

**Product navigation — never hardcode a URL or product ID.**
New scenarios use `"product": "any"` (below). Scenario files from earlier runs may still name a catalog key such as `"PRODUCTS.withVideo"`; for those, use that exact export from the module helper:

```ts
import { PRODUCTS, openOdPdp } from '../../helpers/od-pdp';

// In the test:
await openOdPdp(page, PRODUCTS.withVideo.path);
```

For `ATC_CANDIDATES` pools, use the helper function that iterates the pool:
```ts
import { ATC_CANDIDATES, configureFirstWorkingCandidate } from '../../helpers/od-pdp';

const { candidate } = await configureFirstWorkingCandidate(page, ATC_CANDIDATES.inStock);
if (!candidate) test.skip(); // no in-stock product found on this environment
```

**`product: "any"` — use the product the developer pasted.** `rbmqa-run` sets the environment variable `RBMQA_PRODUCT_PATH` to the path (with query string) of the product under test, and re-runs a failed test with the next pasted product. Read it from the environment — never hardcode a product:

```ts
const productPath = process.env.RBMQA_PRODUCT_PATH ?? '';

test('[ODP-001] Hero image is shown', async ({ page }) => {
  test.fixme(!productPath, '[env] No product given — RBMQA_PRODUCT_PATH is set by /rbmqa when it runs the tests.');
  await openOdPdp(page, productPath);   // the module's navigation helper if there is one, otherwise page.goto(productPath)
  // ...
});
```

If the scenario's `product` is `null`, it involves no product page: navigate using `page.goto(BASE_URL + <path>)` only if a path appears explicitly in the scenario's `given`. If no path is given, mark the test `test.fixme` explaining what page is needed.

**If no fixture or product path is available:**
Do not set up state via UI navigation (slow, fragile). Use direct API calls in the test setup if the API allows it.

**Session bootstrap — required for in-page requests.**
If a scenario's `given` or `then.api` requires cookies, authentication, or an in-page `fetch` call (e.g. calling the BFF GraphQL API from inside `page.evaluate`), call `bootstrapSession` from `helpers/intents.ts` before navigating:

```ts
import { bootstrapSession } from '../../helpers/intents';

// In Arrange, before page.goto or openOdPdp:
await bootstrapSession(page, { csrMode: true });
```

Without this, in-page requests will be rejected by nginx (no session cookies). The repo context will tell you if the helper is available.

**Feature flags — if a scenario requires a flag to be forced ON or OFF:**
Look in the helper index for a flag helper (for example `setFeatureFlag` in `helpers/flags.ts`, which sets a cookie) and open it to see what it can do — it only reaches flags the app reads from a cookie. If it can force this flag, use it. If no helper can, mark the test `test.fixme` with the `[flag]` tag, naming the flag:

```ts
test('[VMC-001] Feature flag VM coordinates', async () => {
  test.fixme(true, '[flag] No helper can force feature-vm-coordinates ON (setFeatureFlag only reaches cookie-readable flags) — needed for: "VM coordinates are shown". Engineer must add flag control.');
});
```

**If no `mocks` fixture exists for `@ui-flow` scenarios:**
`@ui-flow` scenarios mock our own API to simulate error states. If neither the fixtures nor the helper index has a `mocks` fixture or a helper that stubs our own API, mark as `test.fixme` with the `[mock]` tag:

```ts
test('[VMC-005] VmCoordinates fallback', async () => {
  test.fixme(true, '[mock] No mocks fixture to stub the GraphQL response — needed for: "fallback shows when the API fails". Engineer must add a mock helper.');
});
```

**If neither a fixture, product catalog entry, nor an API path is available:**
Mark the test as `test.fixme` with the `[fixture]` tag and a clear note:

```ts
test('[CHK-002] Guest checkout', async () => {
  test.fixme(true, '[fixture] No fixture, helper or API path for an authenticated guest session — needed for: "guest user with one item in cart". Engineer must create the fixture.');
});
```

Do not skip. Do not guess. `test.fixme` keeps the test visible, tracked, and shows as "skipped" in results (not a failure).

---

## 3. Act — performing the when action

`when` is always one user action. Translate it to the minimum Playwright interactions that trigger the outcome.

- One `when` = one Act block. Never combine two user actions into one Act.
- Use locators in this order — no exceptions:
  1. `getByTestId('<data-testid>')` — always try first. The value must be on the allowed-ids list you were given (the id already exists in the app, or the test-id step added it). Never invent an id.
  2. `getByRole('button', { name: 'Place Order' })` — only when no test id exists.
  3. `getByLabel` / `getByPlaceholder` — only for form fields with no test id.
  4. **Never:** XPath, CSS selectors, class names, `.first()`, `{ force: true }`, `{ strict: false }`.

Every element a scenario needs already has an allowed id: the test-id step (`rbmqa-tests` step 2b) adds missing ids to the app, or has asked the developer how to proceed. An element can still be marked NONE when the developer chose to continue without an id — then use role/label as above. If neither is usable, **do not write that test**: report it as "not written: no usable locator for <element>". Never invent a locator, and **never use `test.fixme` for a missing test id**.

---

## 4. Assert — translating then lines

Every `then` line in the scenario becomes exactly one assertion. No more, no less.

**`then.ui`** → visible element assertions:
```ts
await expect(page.getByTestId('confirmation-heading')).toBeVisible();
await expect(page.getByTestId('order-number')).toHaveText(/ORD-\d+/);
```

**`then.api`** → network call assertions (set up the listener BEFORE the Act):
```ts
const orderResponse = page.waitForResponse(r =>
  r.url().includes('/api/orders') && r.request().method() === 'POST'
);
// ... Act ...
const response = await orderResponse;
expect(response.status()).toBe(201);
```

**`then.state`** → follow-up data assertions via API request:
```ts
const order = await request.get(`/api/orders/${orderId}`);
expect((await order.json()).status).toBe('PLACED');
```

**Exactness rules:**
- Assert every `then` line — missing one is a gap in coverage
- Assert nothing beyond the `then` lines — extra assertions hide intent and break on unrelated changes
- Never delete or loosen an assertion to make a test pass — the failure means something

---

## 5. Test structure

```ts
import { test, expect } from '../fixtures';

test('[ID-001] Scenario title',
  { tag: ['@e2e', '@jira:SHOP-142'] },
  async ({ page, request }) => {

    // Arrange
    await loggedInUser(page);           // fixture from repo context
    await cartWithItem(page, itemId);   // fixture from repo context

    // Act
    const orderResponse = page.waitForResponse(r =>
      r.url().includes('/api/orders') && r.request().method() === 'POST'
    );
    await page.getByTestId('place-order-btn').click();

    // Assert — ui
    await expect(page.getByTestId('confirmation-heading')).toBeVisible();
    // Assert — api
    expect((await orderResponse).status()).toBe(201);
  }
);
```

- **Imports: `import { test, expect } from '../fixtures';`** (a spec lives in `tests/<module>/`). A test that needs a module fixture imports them from that fixtures file instead (`'../<name>-fixtures'`, which extends `../fixtures`; `rbmqa-fixtures` creates it). Never import `test` or `expect` from `@playwright/test`. The repo's `test` records every run and attaches a screenshot to every failure; with a direct import the run leaves **no video and no screenshot**. Type-only imports (`import type { Page } from '@playwright/test'`) are fine.
- Title starts with `[<scenario-id>]` — always.
- Tags copied exactly from the scenario — never add, remove or invent tags.
- Arrange → Act → Assert order — always.
- `then.api` listeners are set up **before** the Act, never after.
- `await page.waitForTimeout(...)` is never used — Playwright's auto-wait handles timing.

---

## 6. Mocks

Mocking determines what gets intercepted during Arrange and Assert. The rule depends on test type:

- `@e2e` tests — mock only third-party hosts (Stripe, analytics, CDNs). **Never mock our own API.**
- `@ui-flow` tests — may mock our own API paths to simulate states the real backend cannot produce (e.g. a 500 error, a timeout).
- Never mock app logic (components, local state, modules) — that defeats the purpose of an E2E test.
- Never call `page.route()` directly in a spec. Use the `mocks` fixture or the test framework's mock helper from the repo context.
- **If no `mocks` fixture or mock helper appears in the repo context**, the `@ui-flow` test cannot be written — mark it `test.fixme` with the `[mock]` tag naming what is missing. Do not call `page.route()` as a workaround.

---

## 7. File organisation

- Tests for module `X` go in `<repoDir>/tests/X/`.
- One spec file per feature area — not one file per scenario.
- File name: `<module>.<feature>.spec.ts` (e.g. `checkout.happy.spec.ts`, `checkout.errors.spec.ts`).
- Group tests inside a file under `test.describe('<Module>: <feature>', () => { ... })`.
- Do not create fixtures, helpers or page objects inside spec files, and do not create them anywhere else either. If one is needed and is not in the helper index, mark the test `test.fixme` with the `[fixture]`, `[mock]` or `[flag]` tag and name what is missing. The `rbmqa-fixtures` step — the only step allowed to create them — builds them in the run step, after the product URLs are checked, and rewrites the test.

---

## 8. When to mark a test `test.fixme`

`test.fixme` means: **this test cannot be written yet, because something that does not exist must be added first — by an engineer, or by a clarified scenario.** It is a to-do list for people, and the coverage report turns it into one. Use it **only** for the reasons below, and start the reason string with the matching tag so the report can group them:

| Tag | Use when | The reason must name |
|---|---|---|
| `[fixture]` | the `given` state, or a helper or page object the test needs, is missing from the repo (`rbmqa-fixtures` builds it before the run) | what is needed, and what it must do |
| `[mock]` | an `@ui-flow` scenario must stub our own API and there is no `mocks` fixture or helper (`rbmqa-fixtures` builds it) | the operation or endpoint, and the response to stub |
| `[flag]` | a feature flag must be forced and no helper can force it (`rbmqa-fixtures` builds the control) | the flag, and why the existing helper cannot |
| `[page]` | `product` is `null`, no path is given, and the scenario needs a specific page | which page or path is needed |
| `[unclear]` | a `when` or `then` line cannot be turned into exactly one action or assertion | the line, and the question to answer (this one is for the scenario author, not an engineer) |
| `[env]` | the run was started without something the pipeline normally provides (no `RBMQA_PRODUCT_PATH`) | what was missing |

Format — one line, tag first:
`test.fixme(true, '[<tag>] <what is missing> — needed for: <the given/when/then line>. <what must be added>.')`

**Before you use any tag**, check the fixtures, the module helper and the helper index. "I was not told about it" is not a reason: if a helper in the index might do the job, open it and read what it can do.

**Never mark a test `test.fixme` because:**
- **the test might fail.** A failing assertion is a result, not a gap — write the test and let the report show it as Failing. `fixme` would hide a real bug.
- **the pasted product lacks the feature, or the scenario needs a product with a particular property** (a swatch with no image, a legacy template, an inactive product, …). The developer pastes the products and knows what is being tested; the test runs on them, fails on one that does not fit and is retried on the next. Never look for a "known product" and never `fixme` for the lack of one.
- **an element has no test id, or you are unsure about a locator.** The test-id step adds ids to the app, or the developer decides what to do. Use only the allowed ids, else role/label; if neither is usable, do not write the test and report it as not written.
- **the scenario is long or hard.** Write it.
- **the page is slow or flaky.** Rely on Playwright's auto-wait; never sleep.
- **the app behaves differently from the scenario.** That is a bug to report as Failing, not something to skip.

A tracked gap is better than a test that silently passes on wrong assumptions — but a hidden failure is worse than either.

**`test.fixme` vs `test.todo`:**
- Use `test.fixme(title, async () => { test.fixme(true, 'reason') })` — it has a body, shows as skipped in results, and the reason is visible in the report.
- Never use `test.todo(message)` — it has no body, appears differently in results, and is harder to surface in coverage.
- Never write `test.fixme('title')` with only a title. At file level Playwright reads a lone string as a *condition*, not a test name: it declares no test and marks **every test in that spec file** as fixme (skipped, with no reason). Always use the body form shown below.

The correct form:
```ts
test('[VMC-001] Feature flag VM coordinates', async ({ page }) => {
  test.fixme(true, '[flag] No helper can force feature-vm-coordinates ON — needed for: "VM coordinates are shown". Engineer must add flag control.');
});
```

---

## 9. App source — the only permitted edit is adding `data-testid`

The pipeline may change **exactly one thing** in the app repo (for example `estore-ui`): it may **add `data-testid="…"` attributes to existing JSX elements**. Nothing else, ever.

**Who:** only the test-id step of `rbmqa-tests` (step 2b), once, in sequence, before the writers start. Writer agents never edit the app repo — they receive the list of ids that exist.

**Allowed:** inserting ` data-testid="<id>"` into the opening tag of an element that already exists, in a `.tsx` or `.jsx` file under `src/`.

**Forbidden, all of it:** changing, adding or removing anything else — text, imports, props, types, class names, `aria-*`/`role`, logic, formatting or whitespace; renaming or removing an existing `data-testid`; creating, deleting or renaming files; editing config, `package.json`, lockfiles, the app's own tests or anything outside `src/`; running a formatter or `--fix` linter; staging, committing, branching, stashing, resetting, cleaning or pushing; touching any file that already had uncommitted changes.

**Which elements:** only elements a scenario's `when` or `then` must find that have no existing static id which is unique in `src/`.

**Where the id goes:** on a native DOM element (`button`, `input`, `div`, …). On a custom component only if its definition visibly forwards `data-testid`, `...props` or `...rest` to a DOM node; otherwise add nothing: the element is reported as blocked and the developer decides what to do (`rbmqa-tests` step 2b, step 6).

**The id:** a string literal in kebab-case, `<component>-<element>` (for example `monogram-dialog-confirm-button`), describing the element's role — not its text or position; never a dynamic expression; never a generic word such as `button`, `icon` or `wrapper`; and not already used anywhere in `src/`. (About 92% of the static ids in `estore-ui` are kebab-case.)

**Enforcement:** `node ~/.claude/skills/rbmqa-tests/verify-testid-diff.js` compares the repo with a snapshot taken before the edits and fails on anything that is not a pure `data-testid` insertion (see `rbmqa-tests` step 2b). A failure is undone and reported; it is never left in the app.
