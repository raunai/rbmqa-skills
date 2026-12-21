---
name: rbmqa-scenarios
description: Internal step of the /rbmqa pipeline (not a user command). Prompt-only scenario generation. Reads the app source, drafts business-focused E2E scenarios, and presents them as a reviewed table. No code execution.
argument-hint: <module> <request>
user-invocable: false
---

# Generate scenarios: $ARGUMENTS

Parse `$ARGUMENTS`: first word = `<module>`, rest = `<request>`.

**App repo:** read the application code only inside `<appDir>` — the app repo `/rbmqa` resolved at the start of this conversation. Grep, glob and read there and nowhere else (never in the other repos that sit next to it), and write each scenario's `source` paths relative to it. If you were not given one (this skill was started on its own), find it first as described in `~/.claude/skills/rbmqa/app-repo.md`.

---

## 1. Understand the request

Identify what the developer gave you:
- **Jira key** (e.g. `SHOP-142`) → if a Jira tool is available, read the ticket. Extract: summary, acceptance criteria, affected files.
- **Component name** (e.g. `CheckoutPage`) → search the app source for it.
- **Free text** (e.g. "cart and checkout flow") → use it as the focus.

If the request is ambiguous, ask one clarifying question before reading any code.

---

## 2. Determine scope — answer 3 questions before reading anything

Answer these in order. **Never assume an answer.** If you cannot answer from the prompt alone, say what you are about to investigate and why, then investigate before drafting a single scenario.

### Q1 — What is in scope? (answer from the prompt)
Is the request narrow (one component, one feature) or broad (a whole module, a user flow)?
This sets the ceiling for how many files to read.
If the scope is too broad to investigate fully, tell the developer upfront and ask them to narrow it.

### Q2 — Does the thing behave differently depending on where it is consumed? (answer from code)
Tell the developer: *"Checking all places this is used before drafting scenarios."*

Then grep for all imports and usages of the component or module across the codebase.
For each consumer found, read it briefly and ask: **does this context produce a different outcome than the others?**

- Same outcome everywhere → one scenario covers all consumption points
- Different outcome per context → each context that differs needs its own scenario(s)

Do not assume it is used in only one place. Do not assume it behaves the same everywhere. The grep result decides.

### Q3 — Does the user's state or arrival path change the outcome? (answer from code)
In the consumer files found in Q2, look for:
- Auth or role guards (`isLoggedIn`, `hasPermission`, `userRole`)
- Feature flags or conditional props that change behaviour
- Different entry paths to the same UI (e.g. navigating from search vs from wishlist)

If any of these exist → the user's state or path changes the outcome → generate one scenario per meaningful variant, not one per path.

If none exist → user state does not affect the outcome → one scenario per consumption context is enough.

**After answering all three, tell the developer the shape of the investigation:**
> "Scope: `<what is in scope>`. Found `<N>` consumption points. User state matters: `<yes/no — reason>`. Drafting `<estimated N>` scenarios."

Only then proceed to step 3.

---

## 3. Read the code in depth

Using Read, Glob, and Grep — guided by the answers from step 2:
1. Read the files that implement the focused component or feature.
2. Read each consumer file identified in Q2 where behaviour differs.
3. For each file, focus on:
   - User-facing routes and pages
   - Form fields, validation rules, error messages
   - API calls (method + path + expected status)
   - Navigation flows (what happens after success / failure)
   - Permission or role differences identified in Q3
4. Note the exact file paths — every scenario must cite the file(s) that prove it.

Do not read more than 20 files. If the scope is too large, ask the developer to narrow it.

---

## 4. Build the scenario matrix

Before writing a single scenario, construct this matrix from your findings. This is the bridge between the investigation and the output — every row becomes one or more scenarios.

| Consumption point | User state / arrival path | Expected outcome | Scenario type | Priority |
|---|---|---|---|---|
| PDP | Logged-in, item in stock | Item added, cart count updates | Happy path | P1 |
| Quick-add modal (search results) | Logged-in, item in stock | Item added, modal closes | Happy path | P1 |
| PDP | Guest user | Redirect to login | Journey variant | P2 |
| PDP | Logged-in, item out of stock | Button disabled, error shown | Edge case | P2 |

**Rules for building the matrix:**
- One row per distinct (consumption point × user state) combination that produces a different outcome
- If Q2 found that behaviour is identical across all consumption points → one row is enough for the happy path
- If Q3 found no user state differences → omit the user state column, one row per consumption point
- Do not add rows for combinations you did not find evidence of in the code
- Do not omit rows for combinations you did find — every row must become a scenario

Tell the developer the matrix before drafting. If a row is unclear, say so rather than guessing.

---

## 5. Draft scenarios

For each row in the matrix, write one scenario. Then add:
- Each validation rule visible in code — P2
- Each error branch (API failure, third-party failure) — P2
- Role or permission differences, if any — P2/P3

**Rules:**
- One scenario = one business outcome. Not one per UI click.
- `Given` = the minimum state needed. `When` = exactly one user action. `Then` = what the user observes + what the API does + what state is saved.
- Every scenario must have at least one `then` that is observable to an automated test (an API call, a visible UI element, or a saved record).
- Do not invent pages, products, IDs or copy that are not in the code.
- Do not duplicate a scenario that already exists in `scenarios/<module>.md` (read it first if it exists).

**Type classification — `@e2e` vs `@ui-flow`:**

This is the most important classification decision. Get it wrong and the test writer will be blocked.

| If the scenario's `given` requires… | Type |
|---|---|
| Real app state only (logged-in user, real product, real cart) | `@e2e` |
| A mocked/stubbed API response (e.g. "VmCoordinates returns null", "API returns 500") | `@ui-flow` |
| A forced feature flag state that cannot be set via URL or cookie | `@ui-flow` |
| A UI state the real backend cannot produce on staging | `@ui-flow` |

**Rule: if `given` contains the words "returns", "responds with", "is null", "is unavailable", "fails", or "is disabled" in reference to an API or backend service — it is `@ui-flow`.**

`@e2e` tests never mock our own API. If a scenario is typed `@e2e` but its `given` requires a mocked response, the test writer will be blocked. Catch this in scenario generation, not in test writing.

**Tags — never invent:**
- `type` (`@e2e` or `@ui-flow`) is always set.
- `tags` array: only add tags that exist in the Playwright repo's existing specs. If you have not seen a tag used in existing specs, leave `tags` empty.
- Do not add tags like `@smoke`, `@regression`, `@critical` unless you have seen them used in `tests/` files in this repo.

---

## 6. Assign IDs and save

ID format: `<MODULE-UPPERCASE>-<NNN>` starting from 001 (or continuing from the highest existing ID in `scenarios/<module>.md`).

Write two files:

**`scenarios/<module>.md`** — the human-readable table:

```markdown
# Scenarios: <module>

> Request: <original request>  
> Generated: <today's date>

| ID | Title | Priority | Type | Given | When | Then |
|---|---|---|---|---|---|---|
| CHK-001 | Customer completes checkout with valid card | P1 | @e2e | Logged-in user, one item in cart | Submits valid card details | Confirmation page shown; POST /api/orders → 201; order status PLACED |
| CHK-002 | Checkout blocked when card is declined | P2 | @e2e | Logged-in user, one item in cart | Submits declined card | Error message shown; no POST /api/orders sent |
```

**`scenarios/<module>.json`** — structured for the test writer:

```json
[
  {
    "id": "CHK-001",
    "module": "<module>",
    "title": "Customer completes checkout with valid card",
    "priority": "P1",
    "type": "@e2e",
    "tags": [],
    "given": ["Logged-in user with one item in cart"],
    "when": ["Submits valid card details and clicks Place Order"],
    "then": {
      "ui": ["Confirmation page is shown with order number"],
      "api": ["POST /api/orders returns 201"],
      "state": ["GET /api/orders/{id} shows status PLACED"]
    },
    "product": null,
    "source": ["src/modules/checkout/CheckoutPage.tsx"]
  }
]
```

**`product` field rules:**
- If the scenario navigates to a product page **and needs a specific capability of that product**, set `product` to the named key from the module's `PRODUCTS` catalog that best fits the scenario's requirements (e.g. `"PRODUCTS.withVideo"`, `"PRODUCTS.inactive"`, `"ATC_CANDIDATES.inStock"`).
- Choose the most specific product that exercises the scenario. If no special capability is needed, use `"any"` — do not pick a catalog product just to have one.
  - Scenario involves a hero video → `"PRODUCTS.withVideo"`
  - Scenario involves an inactive/unavailable product → `"PRODUCTS.inactive"`
  - Scenario involves add to cart → `"ATC_CANDIDATES.inStock"` (not a named PRODUCTS key — it is a pool, not a fixed product)
  - Scenario involves a finish-only swatch panel → `"PRODUCTS.finishOnly"`
  - Scenario involves a bespoke furniture CTA → `"PRODUCTS.bespokeFurniture"`
  - Scenario needs an ordinary product page and no special product capability → `"any"`
- If the scenario involves **no product page at all** (top navigation, cart, search, …), set `product` to `null`.
- If the module has no product catalog (no matching `helpers/<module-basename>.ts`) but the scenario needs a product page, set `product` to `"any"`.
- **`"any"` means:** at run time the test opens the products the developer pastes into `/rbmqa` — the 1st product first, and if the test fails it is re-run on the 2nd, 3rd, and so on. A scenario that needs a special product (video, inactive, finish-only, bespoke, an add-to-cart pool …) must name its catalog key instead; those tests are never re-run on another product.
- Never invent a product ID. Use only keys that exist in the module's helper file.

---

## 7. Present the table

Print the full Markdown table from `scenarios/<module>.md` in the conversation.
Below it, show a one-line summary:
> `<N> scenarios drafted (P1: X, P2: Y, P3: Z). Source files: <list>.`

Then stop and wait for the developer's approval before anything else runs.

---

## 8. Lock

The one place this skill touches the shell, and only for the lock. Follow `~/.claude/skills/rbmqa/lock.md`.
- Standalone start (not from `/rbmqa`): acquire the module lock before step 1.
- The scenario files are saved in step 6 before the developer approves. The saved table stays in `scenarios/<module>.md` and can be read again later without regenerating.
- Release the lock only if this skill acquired it.
