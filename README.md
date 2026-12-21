# rbmqa Skills

Claude skills for E2E test automation using Playwright. Takes a plain-language prompt and produces scenarios, writes tests, runs them, and generates a coverage report. Runs can be paused and continued phase by phase, and several modules can run in parallel.

## Skills

Only **`/rbmqa`** is a command. Every other skill is an internal step that `/rbmqa` loads; they are hidden from the `/` menu (`user-invocable: false`) and cannot be typed.

| Skill | Role |
|---|---|
| `rbmqa` | **The command:** `/rbmqa <prompt>`. Runs the 4 steps in sequence and locks the module while it runs |
| `rbmqa-scenarios` | internal — generates scenarios |
| `rbmqa-tests` | internal — writes Playwright tests from approved scenarios, and may add `data-testid` attributes to the app (nothing else) |
| `rbmqa-conventions` | internal — hard rules every test must follow |
| `rbmqa-run` | internal — runs the test suite for a module |
| `rbmqa-coverage` | internal — generates the coverage report |

`rbmqa/lock.md` and `rbmqa/app-repo.md` are not skills — they are the per-module lock protocol and the "find the app repo" procedure the skills above share.

## Setup

1. Clone this repo:
   ```bash
   git clone https://github.com/raunai/rbmqa-skills.git
   cd rbmqa-skills
   ```

2. Install the skills into `~/.claude/skills/`:
   ```bash
   ./install.sh
   ```
   Add `--lock` to make the installed files read-only so Claude cannot edit them by accident: `./install.sh --lock`.

3. Open Claude Code CLI or Claude Desktop — no restart needed. Type `/rbmqa` to verify.

You also need Node.js (the run skill reads the Playwright repo's environment list with it) and the Playwright repo (`rh-playwright`) — the test-writing step clones it to `~/Desktop/playwright` if it is not on your machine.

## Where are my files?

Everything except the tests themselves is saved in the folder you started Claude in — the **working folder**. `/rbmqa` prints its full path at the start of a run and lists every file's full path at the end.

| What | Where |
|---|---|
| Scenario table | `<working folder>/scenarios/<module>.md` (and `.json`) |
| Coverage report | `<working folder>/reports/<module>-coverage.md` |
| Run results, videos, screenshots | `<working folder>/.results/` — a **hidden** folder (in Finder press ⌘⇧. to show it) |
| The tests | the Playwright repo, `tests/<module>/` |
| The module lock | `~/.claude/rbmqa-locks/<module>` — user level (not in the working folder); exists only while a run is in progress |
| Test ids added to the app | the app repo, uncommitted — `git -C <app repo> diff` |

Open the report with `open <path>` on macOS, or just tell Claude "open the report".

**Start from a plain folder of your own** — not from inside the Playwright repo or the app repo. Otherwise `scenarios/`, `reports/` and `.results/` would be created inside that repo as untracked folders; `/rbmqa` warns you and asks before continuing.

## Updating

```bash
cd rbmqa-skills && git pull && ./install.sh
```

- Your previous copies are moved to `~/.claude/skills-backup/<timestamp>/`, never deleted. (The backup folder is deliberately outside `~/.claude/skills/`; Claude would load any `SKILL.md` it found there.)
- `./install.sh --check` only reports whether your installed skills differ from the checkout (exit code 1 if they do) — useful to see whether someone edited a local copy.
- Updating works whether or not you used `--lock`.

## The app repo

The first time `/rbmqa` runs on a machine it asks **once**: "What is the application's name in its `package.json`?" — the value of the `"name"` field (for example `estore-ui`, which can differ from the folder name; it is not the Playwright or test project, whose names are `rh-playwright` or `rbmqa`). It first shows the git repos under the current folder with their `package.json` names to make the answer easy. The answer is saved in `~/.claude/rbmqa-config.json` (outside the skills folder, so updating the skills never deletes it).

On every later run it finds the folder by itself — it looks for a git repo under your home folder whose `package.json` has that name — and only asks if **several** folders match (for example two clones) or none. It refuses test projects and `e2e-*` folders. Say "change the app" to switch to another application. The repo it finds is used by the scenario step (which reads only inside it) and by the test-id step (the only place a `data-testid` may be added); nothing else asks again.

## Pausing and continuing

Nothing is saved between sessions except the files each phase produces, all in the folder where you ran `/rbmqa`:

| Phase | Internal skill | Saves |
|---|---|---|
| Scenarios | `rbmqa-scenarios` | `scenarios/<module>.md` (the table) and `.json` (what the test writers read) |
| Tests | `rbmqa-tests` | spec files in the Playwright repo, under `tests/<module>/` |
| Run | `rbmqa-run` | `.results/<module>.<site>.p<k>.json` (Playwright's results for each pass — pass 1 on the first product, pass 2 on the second, …), `.results/<module>.<site>.merged.json` (one final result per test — what coverage reads), `.results/<module>.meta.json` (the list of runs: which environment, product URLs and passes) and `.results/<module>-<site>-p<k>-artifacts/` (traces, videos, screenshots) |
| Coverage | `rbmqa-coverage` | `reports/<module>-coverage.md` |

To continue later:

- **Same conversation:** reopen it with Claude Code's built-in **`/resume`**, then ask for the next phase ("run the tests now"). Claude still has the whole conversation, including your earlier decisions.
- **Fresh session:** run `/rbmqa` from the same folder and name the phase and the module, for example `/rbmqa run the tests for 16-od-pdp`. It runs just that phase on the files already on disk instead of starting over.

Every phase is safe to repeat: the tests phase only writes scenarios that have no test yet, and the run and coverage phases read what is on disk. Running the tests phase counts as your approval of the saved scenarios.

## Running in parallel

- **Different modules** can run at the same time in separate terminals. Each module has its own scenarios, tests, results, artifacts folder and lock.
- **The same module** is protected by a lock kept at one fixed user-level place, `~/.claude/rbmqa-locks/<module>`, so sessions started from different folders still see it. A second session is told who holds it and since when, and can take over only if you say yes (for example after a crash).
- Every run opens its own visible browser windows — use fewer workers when running several modules at once.

## How a run picks its environment

The run step asks for **product URLs** (comma-separated, full `https://` URLs — names like `stg3` or `prod` are rejected). The URLs may be on several sites (for example `intb` and `stg2`): they are grouped by site, and each site is tested in its own run, one after the other, with its own results file. The coverage report then compares the sites. The site is matched against the Playwright repo's environment list (`dashboard/dashboard.config.json`) and the run uses that `TEST_ENV`; an unknown host falls back to `BASE_URL` with default auth. Production hosts need an explicit confirmation. Before any test runs, every product URL is requested (following redirects) and must return a real HTML page: error statuses, non-HTML or empty responses, and unreachable hosts stop the run (with a VPN hint for VPN-only environments), while bot-protection pages and redirects away from the product (to a different path or host) only produce a warning. 

**Products.** On each site the pasted URLs, in the order you pasted them, are the products under test. Scenarios marked `"product": "any"` run on the first one; a test that fails is re-run on the second, then the third, and so on, and the report shows which product it passed on — or that it failed on all of them. Scenarios that need a special catalog product (video, inactive, add-to-cart pool, …) keep using that product and are never retried on another. The retry logic lives in `rbmqa-run/passes.js`.

## When a test is marked `test.fixme`

A `test.fixme` means *the test cannot be written yet because something that does not exist must be added first*. It is only used for the reasons below, each tagged at the start of its reason so the coverage report can turn them into a to-do list ("Engineer actions"):

| Tag | Meaning |
|---|---|
| `[fixture]` | the `given` state has no fixture, helper or API path in the Playwright repo |
| `[mock]` | an `@ui-flow` scenario must stub the app's own API and there is no `mocks` fixture or helper |
| `[flag]` | a feature flag must be forced and no helper can force it |
| `[page]` | the scenario needs a specific page and none was given |
| `[unclear]` | a `when`/`then` line cannot become exactly one action or assertion (for the scenario author) |
| `[env]` | the tests were started outside `/rbmqa`, so no product was provided |

A test is **never** marked `fixme` because a test id is missing — the pipeline adds the id to the app, and if it truly cannot (for example the file has your uncommitted changes, or you declined edits on `develop`) it stops and asks you: fix and retry, continue with role/label locators, or leave those scenarios out for now (the coverage report then shows them as No test). Nor because it might fail, because a pasted product lacks the feature (the retry on the next product covers that), or because the writer was unsure of a locator. Those show up as Failing, so a real bug is never hidden. Before using a tag the writer checks the fixtures, the module helper and a **helper index** of every exported helper in the repo, so "not in the context" can no longer mean "not told about it".

## Recordings and screenshots

Every test run is **recorded** — the Playwright repo's own recorder (`PW_RECORD=all`) saves one `recording.webm` per test — and every **failing** test also gets a **screenshot**. Files are kept per pass in `.results/<module>-<site>-p<k>-artifacts/` (screenshots in a `screenshots/` sub-folder). The run output lists the video and screenshot of each failed test, and the coverage report has an **Evidence** column linking them. Playwright clears a pass's folder at the start of the next run of the same module and site, so copy anything you want to keep.

This needs every spec to import `test` and `expect` from the repo's `../fixtures` (the conventions require it, and `rbmqa-tests` checks for it). A spec that imports straight from `@playwright/test` would leave **no** video and **no** screenshot: with recording on, the repo switches its built-in video and screenshots off.

## Debugging a failing test

**Start from the coverage report** (`reports/<module>-coverage.md`). A scenario with status **Failing** has a *Note* (the first line of the error) and an *Evidence* column linking its video and screenshot. In order:

1. **Screenshot** — what the page looked like at the moment of failure.
2. **Video** — how it got there (slow load, a dialog in the way, a bot-protection page, a wrong click).
3. **`error-context.md`** — next to the recording, in the test's folder under `.results/<module>-<site>-p<k>-artifacts/`: the error with expected vs received values and Playwright's call log.
4. **Which product** — the report says if a test "failed on all N products" or passed on a later one. `.results/<module>.<site>.merged.json` lists every attempt with its product and error.

**What the symptom usually means**

| What you see | Likely cause | What to do |
|---|---|---|
| `getByTestId('…')` not found, and the id was **added** by the test-id step | The id exists only in your **local** app source. An environment runs *deployed* code, so it is missing there until your change is committed, merged and deployed (it does exist on the `local` environment, your dev server) | Check `git -C <app repo> diff`; deploy the change, or run against `local` |
| Locator not found, the id already existed | The element is not rendered for that product, or the id changed | Compare with the other products' results; open the video |
| Passed on a later product, failed on the first | The first product lacks the feature or data — the test is fine | Nothing to fix; consider which products you paste |
| Timeout, blank page or a challenge page in the video | Slow environment, VPN dropped, or bot protection | Check the URL warnings from the run; re-run |
| `expected …, received …` | A real app bug, or a scenario whose `then` line is wrong | Compare with the scenario in `scenarios/<module>.md`; fix the scenario or file the bug. Never hide it with `test.fixme` |
| Status **Pending fixture** (`fixme`) | Not a failure: something has to be added first | See the **Engineer actions** table in the report |

**Re-run one scenario by hand** (headed, from the Playwright repo; `PW_OUTPUT_DIR` keeps the repo's own `test-results` untouched):
```bash
cd <Playwright repo> && env TEST_ENV=<env> PW_BASE_GREP='.' \
  RBMQA_PRODUCT_PATH='<product path and query>' PW_RECORD=all PW_OUTPUT_DIR=/tmp/rbmqa-debug \
  npx playwright test tests/<module>/ --grep '\[CHK-003\]' --headed
```
Add `--debug` to step through it in Playwright's Inspector. Use `TEST_ENV=local` for your local dev server.

## What the skills may change

| Where | What the pipeline may do |
|---|---|
| Your working folder | Write `scenarios/`, `.results/` and `reports/` |
| `~/.claude/rbmqa-locks/` | Hold the per-module lock: one small folder per module while a run is in progress |
| The Playwright repo | Write spec files under `tests/<module>/` — nothing else. It never pushes |
| The app repo (for example `estore-ui`) | **Add `data-testid="…"` attributes to existing JSX elements — and nothing else** |

The app-repo permission is narrow on purpose, and it is enforced by a script, not just by instructions. In `rbmqa-tests` step 2b the test writer takes a snapshot of the app repo, adds only the ids the scenarios need (kebab-case, unique in `src/`, on elements that have no usable id), and then `rbmqa-tests/verify-testid-diff.js` checks the git diff. The check fails on any change that is not a pure `data-testid` insertion: edited text, imports, formatting, renamed or removed ids, new/deleted/renamed files, non-`.tsx`/`.jsx` files, files outside `src/`, a duplicate id, a file that no longer parses, a commit or a staged change. A failed check is undone and reported; it is never left in the app. Added ids exist only in your local source until you commit, merge and deploy the change — the run asks before testing a deployed environment with them (see *Debugging a failing test*).

Also guaranteed: files you already have uncommitted changes in are never edited; if the app repo is on `develop`, `main`, `master` or a `release*` branch the skill asks first; and nothing is ever staged, committed or pushed in the app repo — you review `git diff` and commit under your own ticket. If the app repo cannot be found, no ids are added and the tests use `test.fixme` naming the id an engineer must add.

## Contributing

Changes to the core skills must go through a pull request and be approved by a maintainer before merging to `main`. Do not edit skill files directly on your local machine and expect those changes to be shared — only changes merged to `main` are the canonical version.
