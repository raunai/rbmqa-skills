---
name: rbmqa
description: Master E2E pipeline. Derives module name from the prompt, then runs scenario generation, test writing, test execution and coverage in sequence.
argument-hint: <what to test — Jira key, component name, or free description>
---

# E2E pipeline: $ARGUMENTS

`<request>` = `$ARGUMENTS` (the full prompt — no module name required from the developer).

Run the steps below in order. Do not skip a step or move to the next until the current one is complete.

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

Tell the developer:
> "Tests will be written to `tests/<module>/`."

Then proceed immediately. Do not wait for confirmation. `<module>` is locked and passed to every child skill unchanged.

---

## Step 1 — Generate scenarios
Load and follow the `rbmqa-scenarios` skill.
Pass it: module = `<module>`, request = `<request>`.

**Gate:** After the scenario table is presented, pause and ask:
> "Here are the draft scenarios. Approve to continue to test writing, or tell me what to change."

Do not proceed to Step 2 until the developer approves.

---

## Step 2 — Write tests
Load and follow the `rbmqa-tests` skill.
Pass it: module = `<module>`.

Wait for all writers to finish before moving on.

---

## Step 3 — Run tests
Load and follow the `rbmqa-run` skill.
Pass it: module = `<module>`.

---

## Step 4 — Coverage report
Load and follow the `rbmqa-coverage` skill.
Pass it: module = `<module>`.

---

## Done
Show a one-paragraph summary: module name, scenarios approved, tests written, pass/fail count, coverage percentage.
