---
name: rbmqa-run
description: Internal step of the /rbmqa pipeline (not a user command). Runs the Playwright test suite for a module. Asks for product URLs, resolves the target environment from them, checks that every URL returns a real HTML page, builds and proves any fixture, helper or page object that blocked tests need (rbmqa-fixtures), runs the tests headed on the first product and re-runs failures on the next ones, saves structured results, and reports pass/fail per scenario.
argument-hint: <module>
user-invocable: false
---

# Run tests: $ARGUMENTS

`<module>` = `$ARGUMENTS`.

Follow `~/.claude/skills/rbmqa/lock.md`. If this skill was started by `/rbmqa` the lock is already held — do not acquire it again. If it was started on its own, acquire the module lock now and release it when the skill ends.

---

## 1. Resolve Playwright repo path

Find the repo by searching for its `package.json` on this machine:
```bash
find ~ -name "package.json" -not -path "*/node_modules/*" -exec grep -l '"rh-playwright"' {} \; 2>/dev/null
```

**One result** → take the parent directory of that `package.json` as `<repoDir>`.

**Multiple results** → show the list to the developer and ask them to confirm which one to use. Wait for their answer before continuing.

**No results** → stop immediately:
> "Playwright repo not found on this machine. The tests have to be written first — the test-writing step clones the repo. Ask me to write the tests for `<module>`."

Do not clone here. There is nothing to run without tests already written.

---

## 2. Check prerequisites

Verify the test files exist:
```bash
ls <repoDir>/tests/<module>/
```
If the folder is empty or missing, stop and tell the developer the tests have to be written first, and offer to write them.

---

## 3. Ask for product URLs

Ask the developer:
> "Paste the product URLs you want to test against, comma-separated."
> Example: `https://stg3.rhnonprod.com/us/en/catalog/product/product.jsp/prod31850060, https://stg3.rhnonprod.com/us/en/catalog/product/product.jsp/prod32350465`

(If `.results/<module>.meta.json` exists from an earlier run, you may offer the `productUrls` of its `runs`: "Use the same URLs again, or paste new ones?" — and still run the validation below.)

Wait for their answer. Parse the response as a comma-separated list of URLs. Trim whitespace from each.

**Validation — reject keywords, require full URLs:**
If the developer pastes a name or keyword instead of a URL (e.g. `staging`, `stg2`, `stg3`, `prod`, `local`, or any value that does not start with `http://` or `https://`), stop and repeat the question:
> "Please paste full product URLs starting with `https://` — environment names like `staging` or `stg3` are not accepted."

Do not proceed until every entry in the list is a valid URL starting with `http://` or `https://`, with no spaces, quotes, backticks or `$` in it (the URLs are passed to a shell command in step 4).

### Group the URLs by site

The URLs may be on different sites (for example `intb` and `stg2`). Parse them with Node — it also rejects anything that is not a well-formed http(s) URL:
```bash
node -e "const g=new Map();for(const u of process.argv.slice(1)){let p;try{p=new URL(u)}catch{console.log('INVALID\t'+u);continue}if(!/^https?:$/.test(p.protocol)){console.log('INVALID\t'+u);continue}console.log(p.origin+'\t'+u+'\t'+p.pathname+p.search)}" '<url 1>' '<url 2>'
```
Each output line is `<origin>` TAB `<url>` TAB `<path>` (the product page path with its query string). A line that starts with `INVALID` is a URL that cannot be parsed: stop and repeat the question, naming it.

Group the lines by origin (scheme + host + port, no trailing slash), keeping the order you were given. Each group is one **site**: call its origin `<envUrl>` (e.g. `https://site-a.example.com`). Its URLs, **in the order pasted**, are the site's **products** — product 1, product 2, … — each with its `<path>`. Tell the developer how you grouped them, for example:
> "2 sites: `https://site-a.example.com` (1 URL) and `https://site-b.example.com` (2 URLs). Each site is tested in its own run, one after the other. On a site the tests run on the first URL; a test that fails is re-run on the next URL, and so on."

### Resolve the environment name

Do this for **each site**. The Playwright repo selects an environment with `TEST_ENV`, and **ignores `BASE_URL` whenever `TEST_ENV` is set**. Match the site's `<envUrl>` to a known environment so the right auth profile and routing are used:
```bash
node -e "const c=require('<repoDir>/dashboard/dashboard.config.json');for(const [k,v] of Object.entries(c.environments))console.log(k+'\t'+v.baseUrl.replace(/\/$/,'')+'\t'+(v.needsVpn?'vpn':'-'))"
```
The third column says whether the environment needs the VPN. Compare `<envUrl>` with each printed base URL (second column):

- **Exactly one match** → `<envName>` = that name.
- **More than one match** (for example `stg2` and `stg2-release` share a host, `prod` and `preprod` share `rh.com`) → show the matching names and ask which one. Wait for the answer.
- **No match** → `<envName>` = none. The run falls back to `BASE_URL=<envUrl>`, but the repo then uses its **default environment's** auth profile and endpoint settings. Tell the developer: "`<envUrl>` is not a known environment, so the run uses `BASE_URL` with default auth settings. Tests that need a signed-in session will be skipped."

**Production guard:** if `<envName>` is `prod` or `preprod`, say so and ask for confirmation before going on:
> "`<envUrl>` is production. The tests will run against the live site. Continue?"

If the answer is no, stop.

Give each site a short **`<envKey>`**, used in file names: `<envName>` when it matched; otherwise the host in lower case with every run of characters other than `a-z` and `0-9` replaced by `-` (add `-2` if two sites would get the same key).

---

## 4. Check every product URL loads

Before running any tests, make sure the pages the tests will hit really come back as web pages. Request **every** pasted product URL, on every site — not just the homepage — following redirects:

```bash
check_url() {
  body=$(mktemp); hdr=$(mktemp)
  info=$(curl -sS -L --max-time 300 -D "$hdr" -o "$body" -w '%{http_code}|%{content_type}|%{url_effective}' "$1" 2>/dev/null); rc=$?
  html=$(grep -a -c -i '<html' "$body")
  bytes=$(wc -c < "$body" | tr -d ' ')
  marks=$(cat "$hdr" "$body" | grep -a -c -i -E 'captcha-delivery|cf-challenge|cf-browser-verification|just a moment')
  code=${info%%|*}
  if [ "$marks" -gt 0 ] && { [ "$code" -ge 400 ] || [ "$bytes" -lt 50000 ]; }; then challenge=1; else challenge=0; fi
  echo "url=$1 rc=$rc status|type|final=$info bytes=$bytes html_tags=$html challenge=$challenge"
  rm -f "$body" "$hdr"
}
for u in '<url 1>' '<url 2>'; do check_url "$u"; done
```

Single-quote every URL (they often contain `?`, `&` or `;`). The timeout is 5 minutes per URL because staging environments can be slow to wake up. Each output line gives: `rc` (curl exit code), HTTP status, content type, the final URL after redirects, body size, the number of `<html` tags, and `challenge` (1 when the response looks like a bot-protection challenge page — a challenge marker such as `captcha-delivery` or Cloudflare's "just a moment" **and** either an error status or a body under 50 KB; a normal page that merely loads the vendor's script is not a challenge).

**The staging hosts send no `Content-Type` header at all**, even for full HTML pages. An empty content type is therefore normal — judge the page by its body (`<html`), and only reject a content type that is present and is not HTML (for example `application/json`).

Classify every URL, checking the rows **in this order**, and print one line per URL (✅ / ⚠️ / ❌ plus the reason):

| Result | When | Message |
|---|---|---|
| ⚠️ Looks bot-protected | `challenge=1`, whatever the status | "`<url>` looks like a bot-protection page (DataDome / Cloudflare). `curl` cannot tell whether the real browser will get through, so the run continues." |
| ❌ No response | `rc` ≠ 0 | `rc` 28: "did not respond within 5 minutes — check the environment is running." `rc` 6 or 7 (cannot resolve / connection refused) and the VPN column of that URL's site is `vpn`: "cannot be reached — connect to the VPN and try again." Any other `rc`: "could not be reached (curl error `<rc>`)." |
| ❌ Error status | status 4xx or 5xx | "`<url>` returned `<status>`. The product may not exist, or the environment may be down or misconfigured." |
| ❌ Not a web page | status 2xx, but a content type is present and is not `text/html`, or the body is empty or has no `<html` tag | "`<url>` returned `<content type>` / an empty page instead of a web page." |
| ⚠️ Redirected elsewhere | 2xx HTML, but the final URL has a different **host**, or a different **path** (compare paths ignoring a trailing `/` and letter case, and ignore the query string) | "`<url>` redirected to `<final>` — the product may be inactive or moved, or the host changed." |
| ✅ OK | 2xx, the body contains `<html`, and the content type is `text/html` or absent | — |

**Any ❌** → stop before running a single test. List every failing URL with its reason and tell the developer: "Fix or remove these URLs and run again." Do not offer to continue anyway.

**Only ✅ and ⚠️** → carry on. Tell the developer:
> "All `<N>` product URLs load (`<W>` warning(s)). Running `<S>` site(s), one after the other: `<envKey list>`."

and repeat the warnings in the results summary at the end of step 6.

**Test ids added earlier in this conversation.** If the test-id step (`rbmqa-tests` step 2b) added `data-testid` attributes, they exist only in the developer's **local** app source. A site whose environment is not `local` runs deployed code that does not have them yet, so every test that uses an added id will fail with "locator not found". Before running such a site, tell the developer how many ids were added and which scenarios use them, and ask:
> "These test ids were added to your local app source, not to `<envUrl>`. Tests that use them will fail until the change is deployed there. Run anyway, or skip this site?"

Run only if they say yes. If the conversation shows no test-id step (for example a fresh session), skip this paragraph.

---

## 4b. Build what blocked tests need (fixtures, helpers, page objects)

Some tests may be marked `test.fixme` because a fixture, helper or page object they need does not exist yet. Before the main run, load and follow the `rbmqa-fixtures` skill. Pass it: module = `<module>`, `<repoDir>`, `<workDir>`, `<appDir>` if it is known, and — from steps 3–4 — the **first site that will actually be run** (its `<envKey>` and `<envArgs>`) with its **first product path**. It finds the blocked tests, writes what is missing in the repo's own style (changing an existing file only by adding lines), rewrites those tests to use it, proves it with a real run on that product, repairs it when it can, and reports what it did. If no test is blocked by such a need it does nothing and says nothing. Then carry on with step 5 — the rewritten tests are part of the run.

---

## 5. Run the suite

Run the module's tests once **per site**, one after the other (never in parallel — two runs would compete for the same browser window and repo). Within a site, work in **passes**, one product at a time:

- **Pass 1** runs every test of the module on the site's **1st product**.
- After each pass, ask the helper which failures may be retried on the next product:
  ```bash
  node ~/.claude/skills/rbmqa-run/passes.js retry .results/<module>.<envKey>.p<k>.json scenarios/<module>.json
  ```
  It prints `{"ids":[…],"grep":"…"}`: the tests that **failed** in this pass and whose scenario has `"product": "any"`. A test tied to a catalog product would fail the same way again, so it is never retried.
- If `ids` is empty, or the site has no further product, the site is finished. Otherwise run **pass k+1** with only those tests (`--grep`) on the **next product**.

`scenarios/<module>.json` is in the folder the pipeline was started from. If it is missing, skip the retry logic and treat every site as a single pass.

Each pass starts from inside the Playwright repo. The `<envArgs>` part depends on the site's environment from step 3:
- environment matched → `TEST_ENV=<envName>`
- no match → `-u TEST_ENV BASE_URL=<envUrl>` (unsets any `TEST_ENV` left in the developer's shell)

```bash
ORIGINAL_DIR=$(pwd) && mkdir -p "$ORIGINAL_DIR/.results" && cd <repoDir> && env <envArgs> \
  PW_BASE_GREP='.' \
  RBMQA_PRODUCT_PATH='<path of product k>' \
  PW_RECORD=all \
  PW_OUTPUT_DIR="$ORIGINAL_DIR/.results/<module>-<envKey>-p<k>-artifacts" \
  PLAYWRIGHT_JSON_OUTPUT_FILE="$ORIGINAL_DIR/.results/<module>.<envKey>.p<k>.json" \
  npx playwright test tests/<module>/ --headed --reporter=list,json --workers=2
```
For passes 2 and up, add `--grep '<grep from the helper>'` (single-quoted) after `tests/<module>/`.

Stream the output live so the developer can watch progress. Before each retry pass, tell the developer: "`<n>` test(s) failed on product `<k>` — retrying them on product `<k+1>`: `<path>`."

Settings, and why each is needed:
- `TEST_ENV=<envName>` → picks the environment (host, auth profile, endpoint routing) from `dashboard/dashboard.config.json`. `BASE_URL` alone would be ignored when `TEST_ENV` is set.
- `PW_BASE_GREP='.'` → the repo's default filter only runs tests tagged `@smoke` or `@regression`; rbmqa tests carry other tags (or none), so without this the module would run **zero tests**. The repo still applies its own exclusions (`@ordering` unless enabled, `@signed-in` without valid auth). A CLI `--grep` is combined with it, so the retry filter works.
- `RBMQA_PRODUCT_PATH` → the product page (path and query) the tests with `"product": "any"` open. Tests tied to a catalog product ignore it.
- `PW_RECORD=all` → the Playwright repo's own recorder: **every test is recorded** (`recording.webm`) and **every failing test gets a screenshot**. It only works for specs that import `test` from the repo's `../fixtures` — which `rbmqa-conventions` requires. With `PW_RECORD` set the repo switches its built-in video and screenshots off, so a spec that imports `@playwright/test` directly would leave **no evidence at all**. (Without `PW_RECORD`, specs using the repo fixtures get a failure screenshot but no video.)
- `PW_OUTPUT_DIR=.results/<module>-<envKey>-p<k>-artifacts` → Playwright wipes its output folder at the start of every run. A private folder per module, site and pass keeps traces, screenshots and videos safe — from the next pass and from other modules running in parallel.
- `PLAYWRIGHT_JSON_OUTPUT_FILE=…` → where the JSON reporter writes. (There is no `--output-file` flag.) The path is absolute because the command runs from inside `<repoDir>`.
- `--reporter=list,json` → live per-test status in the terminal plus machine-readable results. This replaces the repo's default reporters for this run, so no shared `playwright-report/` folder is touched either.
- `--headed` → the browser is visible.
- `--workers=2` → prevents overheating (use 1 if the machine is slow, and lower it when several modules run in parallel).

### Reading the outcome

- A **non-zero exit code only means some tests failed** — that is normal. Carry on with the passes.
- If **pass 1** wrote no results file, the run itself failed before any test started (config error, auth preflight, repo not installed). Show the first error lines from the output, record that site with no passes, and carry on with the remaining sites. If a **later** pass fails to start, stop the passes for this site and keep what the earlier passes produced. Do **not** set `SKIP_AUTH_PREFLIGHT` or change the repo yourself — tell the developer what the repo reported.
- If pass 1 shows **0 tests**, say so and stop: the module folder has no runnable tests, or every test was excluded by the repo's `@ordering`/`@signed-in` rules.

### Save the run details and merge

After a site's last pass, add its entry to `.results/<module>.meta.json` (create the file for the first site) — one entry in `runs` per site, in the order they ran:
```json
{
  "module": "<module>",
  "ranAt": "<UTC timestamp>",
  "runs": [
    {
      "envKey": "<envKey>",
      "envName": "<envName or null>",
      "envUrl": "<envUrl>",
      "productUrls": ["<url 1>", "<url 2>"],
      "mergedFile": ".results/<module>.<envKey>.merged.json",
      "passes": [
        { "pass": 1, "productUrl": "<url 1>", "resultsFile": ".results/<module>.<envKey>.p1.json" },
        { "pass": 2, "productUrl": "<url 2>", "resultsFile": ".results/<module>.<envKey>.p2.json" }
      ]
    }
  ]
}
```
Then merge that site's passes into one result per test:
```bash
node ~/.claude/skills/rbmqa-run/passes.js merge .results/<module>.meta.json <envKey>
```
A test's final status is `passed` if it passed on **any** product (the first one it passed on), otherwise its last failure; `fixme` and `skipped` tests keep their status. The merged file also lists every product each test was tried on.

---

## 6. Parse and display results

After each site's merge, read `.results/<module>.<envKey>.merged.json` (each test has `status`, `durationMs`, `error`, `reason`, `productUrl`, `pass` and `attempts`). With more than one site, print each site's table under its own heading (`### <envKey> — <envUrl>`).

Statuses are `passed`, `failed` (also `timedOut` / `interrupted`), `fixme` (the test is marked `test.fixme`; `reason` says what an engineer must add — after step 4b only what the fixtures step could not build, or what its proof run could not make work) and `skipped`.

If `.results/<module>.fixtures.json` exists (written by step 4b), add under the table the one-table summary of what the step created and updated, and mark every failed test listed in its `testsUsing` with "uses new fixture `<file>`" so the developer also checks that file.

Print a results table. The **Product** column shows which product the test ended on (`1` = the first URL); add `all <n>` when a failed test was tried on several products:

| ID | Title | Status | Product | Duration | Failure reason |
|---|---|---|---|---|---|
| CHK-001 | Customer completes checkout | ✅ passed | 1 | 4.2s | — |
| CHK-002 | Checkout blocked when card declined | ✅ passed | 2 | 2.1s | failed on product 1, passed on product 2 |
| CHK-003 | Guest checkout | ❌ failed | all 3 | 8.3s | Locator `getByTestId('guest-toggle')` not found |
| CHK-004 | Add to cart from wishlist | 🔧 fixme | — | — | No confirmed way to force the feature flag ON |

### Evidence — recordings and failure screenshots

The merged file gives every test a `video` and every failed test a `screenshot` (paths relative to the working folder; `null` when there is none). Under the table, list each failed test with **full paths** — prefix the folder the pipeline was started in (`<workDir>`, from `pwd`), so they can be clicked or copied:
> `CHK-003 — video: <workDir>/.results/<module>-<envKey>-p1-artifacts/…/recording.webm · screenshot: <workDir>/.results/<module>-<envKey>-p1-artifacts/screenshots/CHK-003-failure.jpg`

Then tell the developer where everything is: `<workDir>/.results/<module>-<envKey>-p<k>-artifacts/` (a hidden folder; Finder: ⌘⇧.) — one folder per pass, holding a recording for every test run in that pass. Playwright clears that folder at the start of the next run of the same module, site and pass, so copy anything worth keeping. If a test has **no** video, its spec does not import `test` from `../fixtures`: say so — it is a convention violation to fix.

Then print a one-line summary per site:
> `Results: X passed, Y failed, Z fixme, W skipped out of N tests. Total time: Xs. Environment: <envUrl>.`

---

## 7. On failures

For each failed test, print:
- The exact error message
- The line in the spec where it failed
- Whether it looks like: (a) a locator issue, (b) an app bug, (c) a timeout

Do NOT auto-fix anything. Tell the developer what failed and why.
Then stop. The next step is the coverage report.
