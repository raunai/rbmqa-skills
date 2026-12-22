---
name: rbmqa
description: Generates and runs Playwright E2E tests from a prompt — drafts scenarios for your approval, writes the tests, runs them in a visible browser against the product URLs you paste, and reports coverage. Can also run a single phase for an existing module, e.g. "run the tests for 16-od-pdp".
argument-hint: <what to test — Jira key, component, or description — or a phase for an existing module>
---

# E2E pipeline: $ARGUMENTS

`<request>` = `$ARGUMENTS` (the full prompt — no module name required from the developer).

Run the steps below in order. Do not skip a step or move to the next until the current one is complete.

**Locking:** this pipeline holds a per-module lock while it runs, kept at one fixed place (`~/.claude/rbmqa-locks/<module>`) — see `~/.claude/skills/rbmqa/lock.md` (read it once now). Different modules can run in parallel in separate terminals; the same module cannot.

---

## Step 0 — Derive module name

The module name is owned entirely by this skill. The developer never provides it.

**Find the Playwright repo:**
```bash
find ~ -name "package.json" -not -path "*/node_modules/*" -exec grep -l '"rh-playwright"' {} \; 2>/dev/null
```

**If found** → read the existing module list:
```bash
ls <repoDir>/tests/
```
Match the prompt to an existing folder if one fits. If not, derive a new `NN-kebab-case` name continuing the numbering from the highest existing `NN` prefix.

**If not found** → no existing module list available. Derive a new module name from the prompt using `NN-kebab-case` format, starting from `01-`. Do not stop — `rbmqa-tests` will clone the repo in Step 2.

**Match the prompt to a module:**
- If the prompt clearly maps to one existing folder → use that folder name as `<module>`
- If the prompt spans multiple existing folders OR describes a new cross-cutting flow → derive one new name in `NN-kebab-case` format

**Where files go.** Get the folder the pipeline was started in with `pwd` and call it `<workDir>`. Use its **full path** in every message about files, never a bare `reports/…`. Tell the developer:
> "Tests will be written to `tests/<module>/` in the Playwright repo. Everything else is saved in the folder you started in, `<workDir>`: `scenarios/` (the scenario table), `reports/` (the coverage report) and `.results/` (run results, recordings and screenshots — a hidden folder)."

The module lock is **not** kept in that folder. It lives at one fixed user-level place, `$HOME/.claude/rbmqa-locks/<module>`, so every session on this machine sees it whichever folder it was started in (lock.md).

**Check where you started.** If `<workDir>` is itself a git repository (`[ -d "<workDir>/.git" ]`), tell the developer: "You started in the git repo `<name>`. rbmqa will create `scenarios/`, `reports/` and `.results/` inside it as untracked folders. Starting `/rbmqa` from a separate folder keeps your repos clean. Continue here?" Go on only if they say yes; otherwise stop and tell them to start Claude from another folder.

`<module>` is now locked and passed to every child skill unchanged.

**If the prompt asks for only one phase of a module that already has work** (for example "run the tests for 16-od-pdp", "write the tests for 16-od-pdp", "coverage for 16-od-pdp"), do not start over. Take the lock, find the app repo if that phase needs it (scenarios or tests — see below), load only the skill for that phase — `rbmqa-scenarios`, `rbmqa-tests`, `rbmqa-run` or `rbmqa-coverage` — and use the files already on disk. Then release the lock, stop, and tell the developer which phase comes next. The other skills are internal steps; the developer cannot type them, so this is how a single phase gets started.

**Take the lock** (lock.md §2). On `HELD`, ask about taking over; stop if the answer is no.

**Find the app repo** `<appDir>` — the application the scenarios describe — by following `~/.claude/skills/rbmqa/app-repo.md`. On the **first run on this machine** it asks once for the application's name in its `package.json` and saves it; on later runs it finds the folder by that name itself and asks only if several folders match (or none). Skip this when the request is only to run the tests or build the coverage report. Keep `<appDir>` for the whole pipeline: the scenario and test steps use it and do not ask again.

Then proceed immediately (apart from the app-repo question on the first run, or when several folders match). Do not wait for further confirmation.

---

## Step 1 — Generate scenarios
Load and follow the `rbmqa-scenarios` skill.
Pass it: module = `<module>`, request = `<request>`. It reads the app code only inside the `<appDir>` resolved in Step 0.

**Gate:** After the scenario table is presented, pause and ask:
> "Here are the draft scenarios. Approve to continue to test writing, or tell me what to change."

Do not proceed to Step 2 until the developer approves.

---

## Step 2 — Write tests
Load and follow the `rbmqa-tests` skill.
Pass it: module = `<module>`. It uses the `<appDir>` resolved in Step 0 for the test-id step.

Wait for all writers to finish before moving on.

---

## Step 3 — Run tests
Load and follow the `rbmqa-run` skill.
Pass it: module = `<module>`.

`rbmqa-run` asks for the product URLs itself. After it has checked them it runs the `rbmqa-fixtures` step, which builds and proves any fixture, helper or page object that blocked tests need (in the Playwright repo, uncommitted) before the tests are run.

---

## Step 4 — Coverage report
Load and follow the `rbmqa-coverage` skill.
Pass it: module = `<module>`.

When the report is saved, **release the lock** (lock.md §4).

---

## Pausing

If the developer says to stop or pause at any point, or a step fails and the pipeline cannot continue: release the lock and tell them:
> "Paused after `<last completed step>`. Continue later: reopen this conversation with `/resume` and ask for the next phase, or start a new session in this folder and run `/rbmqa` naming the phase and the module — for example `/rbmqa run the tests for <module>`."

---

## Done
Show a one-paragraph summary: module name, scenarios approved, tests written, pass/fail count, coverage percentage — and, if the fixture step created or changed files in the Playwright repo, how many (they are uncommitted).

Then list **where everything is, as full paths** (`<workDir>` from Step 0): the coverage report, the folder with the videos and screenshots, the scenario table, and the tests folder in the Playwright repo. End with: "Say "open the report" and I will open it." (On macOS that is `open '<workDir>/reports/<module>-coverage.md'`.)
