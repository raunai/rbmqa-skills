---
name: rbmqa-conventions
description: Hard rules every Playwright test written by rbmqa must follow. Load this before writing or reviewing any test. These rules are non-negotiable and checked automatically.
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

**Do not re-read the repo.** Use only what was passed to you. If something you need is not in the context, mark the test `test.fixme` with a note naming what is missing — do not go looking for it yourself.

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

**Product navigation — use the catalog, never hardcode a URL or product ID.**
If the scenario has a `product` field (e.g. `"PRODUCTS.withVideo"`), use that exact export from the module helper:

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

If the scenario's `product` is `null`, navigate using `page.goto(BASE_URL + <path>)` only if a path appears explicitly in the scenario's `given`. If no path is given, mark the test `test.todo` explaining what product or path is needed.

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
Check the repo context for a flag-control helper or cookie. If none exists, mark as `test.fixme` naming the flag:

```ts
test.fixme('[VMC-001] Feature flag VM coordinates — no confirmed way to force feature-vm-coordinates ON in test. Engineer must add flag control before this test can run.');
```

**If no `mocks` fixture exists for `@ui-flow` scenarios:**
`@ui-flow` scenarios mock our own API to simulate error states. If the repo context does not list a `mocks` fixture or a `page.route` helper, mark as `test.fixme`:

```ts
test.fixme('[VMC-005] VmCoordinates fallback — no mocks fixture in repo to stub GraphQL response. Engineer must add a mock helper before this test can run.');
```

**If neither a fixture, product catalog entry, nor an API path is available:**
Mark the test as `test.fixme` with a clear note:

```ts
test.fixme('[CHK-002] Guest checkout — fixture missing: authenticated guest session. Engineer must create fixture before this test can run.');
```

Do not skip. Do not guess. `test.fixme` keeps the test visible, tracked, and shows as "skipped" in results (not a failure).

---

## 3. Act — performing the when action

`when` is always one user action. Translate it to the minimum Playwright interactions that trigger the outcome.

- One `when` = one Act block. Never combine two user actions into one Act.
- Use locators in this order — no exceptions:
  1. `getByTestId('<data-testid>')` — always try first. Value must exist in app source.
  2. `getByRole('button', { name: 'Place Order' })` — only when no test id exists.
  3. `getByLabel` / `getByPlaceholder` — only for form fields with no test id.
  4. **Never:** XPath, CSS selectors, class names, `.first()`, `{ force: true }`, `{ strict: false }`.

If the element has no test id and no usable role/label, mark the test `test.fixme` with a comment naming the missing test id:

```ts
test.fixme('[CHK-003] Guest checkout — missing data-testid on guest toggle button. Add `data-testid="guest-toggle"` to the app.');
```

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
- **If no `mocks` fixture or mock helper appears in the repo context**, the `@ui-flow` test cannot be written — mark it `test.fixme` naming what is missing. Do not call `page.route()` as a workaround.

---

## 7. File organisation

- Tests for module `X` go in `<repoDir>/tests/X/`.
- One spec file per feature area — not one file per scenario.
- File name: `<module>.<feature>.spec.ts` (e.g. `checkout.happy.spec.ts`, `checkout.errors.spec.ts`).
- Group tests inside a file under `test.describe('<Module>: <feature>', () => { ... })`.
- Do not create helpers or page objects inside spec files. If one is needed and not in the repo context, mark the test `test.fixme` and name what is missing.

---

## 8. When in doubt

If anything is unclear — a fixture is missing, a locator does not exist, a `then` line is ambiguous — **do not guess**. Mark the test `test.fixme` with a precise description of what is blocking it. A tracked gap is better than a test that silently passes on wrong assumptions.

**`test.fixme` vs `test.todo`:**
- Use `test.fixme(title, async () => { test.fixme(true, 'reason') })` — it has a body, shows as skipped in results, and the reason is visible in the report.
- Never use `test.todo(message)` — it has no body, appears differently in results, and is harder to surface in coverage.

The correct form:
```ts
test('[VMC-001] Feature flag VM coordinates', async ({ page }) => {
  test.fixme(true, 'No confirmed way to force feature-vm-coordinates ON. Engineer must add flag control.');
});
```
