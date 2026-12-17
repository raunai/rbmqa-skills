---
name: rbmqa-run
description: Runs the Playwright test suite for a module. Asks for target environment, verifies it loads, streams live output, saves structured results, and reports pass/fail per scenario.
argument-hint: <module>
---

# Run tests: $ARGUMENTS

`<module>` = `$ARGUMENTS`.

---

## 1. Resolve Playwright repo path

Find the repo by searching for its `package.json` on this machine:
```bash
find ~ -name "package.json" -not -path "*/node_modules/*" -exec grep -l '"rh-playwright"' {} \; 2>/dev/null
```

**One result** → take the parent directory of that `package.json` as `<repoDir>`.

**Multiple results** → show the list to the developer and ask them to confirm which one to use. Wait for their answer before continuing.

**No results** → stop immediately:
> "Playwright repo not found on this machine. Run `/rbmqa-tests <module>` first — it will clone the repo and write the tests."

Do not clone here. There is nothing to run without tests already written.

---

## 2. Check prerequisites

Verify the test files exist:
```bash
ls <repoDir>/tests/<module>/
```
If the folder is empty or missing, stop and tell the developer to run `/rbmqa-tests <module>` first.

---

## 3. Ask for product URLs

Ask the developer:
> "Paste the product URLs you want to test against, comma-separated."
> Example: `https://stg3.rhnonprod.com/us/en/catalog/product/product.jsp/prod31850060, https://stg3.rhnonprod.com/us/en/catalog/product/product.jsp/prod32350465`

Wait for their answer. Parse the response as a comma-separated list of URLs. Trim whitespace from each.

**Validation — reject keywords, require full URLs:**
If the developer pastes a name or keyword instead of a URL (e.g. `staging`, `stg2`, `stg3`, `prod`, `local`, or any value that does not start with `http://` or `https://`), stop and repeat the question:
> "Please paste full product URLs starting with `https://` — environment names like `staging` or `stg3` are not accepted."

Do not proceed until every entry in the list is a valid URL starting with `http://` or `https://`.

Call the base origin of the first URL (e.g. `https://stg3.rhnonprod.com`) `<envUrl>` — this is used to verify the environment and set `BASE_URL`. Store the full list as `<productUrls>`.

---

## 4. Verify the environment loads

Before running any tests, confirm the environment is reachable. Send an HTTP request to `<envUrl>`:
```bash
curl -o /dev/null -s -w "%{http_code}" --max-time 300 <envUrl>
```
Default timeout: 5 minutes (300 seconds).

**HTML response (2xx or 3xx)** → environment is up, proceed.

**4xx or 5xx** → stop:
> "`<envUrl>` returned `<status>`. The environment may be down or misconfigured. Fix it before running tests."

**Empty / no response / connection refused** → stop:
> "`<envUrl>` did not respond within 5 minutes. Check if the environment is running."

Tell the developer:
> "Environment `<envUrl>` is reachable. Running tests now."

---

## 5. Run the suite

Run all tests for the module from inside the Playwright repo, pointing at the confirmed environment:
```bash
ORIGINAL_DIR=$(pwd) && cd <repoDir> && BASE_URL=<envUrl> npx playwright test tests/<module>/ --headed --reporter=list --reporter=json --output-file=$ORIGINAL_DIR/.results/<module>.json --workers=2
```

Stream the output live so the developer can watch progress.

Flags:
- `BASE_URL=<envUrl>` → overrides the base URL in `playwright.config.ts` with the confirmed environment
- `--reporter=list` → live per-test status in the terminal
- `--reporter=json --output-file=.results/<module>.json` → machine-readable results for the coverage skill
- `--workers=2` → prevent overheating (use 1 if the machine is slow)

---

## 6. Parse and display results

After the run, read `.results/<module>.json`.

Print a results table:

| ID | Title | Status | Duration | Failure reason |
|---|---|---|---|---|
| CHK-001 | Customer completes checkout | ✅ passed | 4.2s | — |
| CHK-002 | Checkout blocked when card declined | ✅ passed | 2.1s | — |
| CHK-003 | Guest checkout | ❌ failed | 8.3s | Locator `getByTestId('guest-toggle')` not found |

Then print a one-line summary:
> `Results: X passed, Y failed, Z skipped out of N tests. Total time: Xs. Environment: <envUrl>.`

---

## 7. On failures

For each failed test, print:
- The exact error message
- The line in the spec where it failed
- Whether it looks like: (a) a locator issue, (b) an app bug, (c) a timeout

Do NOT auto-fix anything. Tell the developer what failed and why.
Then stop. The next step is `/rbmqa-coverage <module>`.
