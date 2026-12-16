---
name: rbmqa-coverage
description: Generates a coverage report by comparing approved scenarios against test results. Shows what is covered, what failed, and what has no test yet.
argument-hint: <module>
---

# Coverage report: $ARGUMENTS

`<module>` = `$ARGUMENTS`.

---

## 1. Resolve Playwright repo path

Find the repo by searching for its `package.json` on this machine:
```bash
find ~ -name "package.json" -not -path "*/node_modules/*" -exec grep -l '"rh-playwright"' {} \; 2>/dev/null
```

**One result** → take the parent directory as `<repoDir>`.
**Multiple results** → show the list, ask the developer to pick one.
**No results** → stop: `"Playwright repo not found. Run /rbmqa-tests <module> first."`

---

## 2. Load data

**Check results file exists first:**
```bash
ls .results/<module>.json
```
If missing, stop:
> "No results found for `<module>`. Run `/rbmqa-run <module>` first."

Then read:
- `scenarios/<module>.json` → the approved scenario list
- `.results/<module>.json` → the Playwright run results (also extract `<envUrl>` from the results metadata)
- `<repoDir>/tests/<module>/` → all spec files, to detect `test.todo` entries

Match each scenario ID to its test result by looking for `[<ID>]` in the test title.
Detect **Pending fixture** by scanning spec files for `test.todo` whose title contains `[<ID>]` — read the todo comment to extract what is missing.

---

## 3. Classify every scenario

| Status | Meaning |
|---|---|
| ✅ **Verified** | Has a test, test passed |
| ❌ **Failing** | Has a test, test failed |
| ⚠️ **No test** | In `scenarios/<module>.json` but no matching test found |
| ⏭️ **Skipped** | Test exists but was skipped (`.skip`) |
| 🔧 **Pending fixture** | Test exists as `test.todo` — waiting for a fixture or test id to be created by an engineer |

---

## 4. Print the coverage table

```
# Coverage report: <module>
Generated: <today's date>
Environment: <envUrl>

## Summary
| Metric | Count | % |
|---|---|---|
| Total scenarios | N | 100% |
| Verified (passing) | X | X% |
| Failing | Y | Y% |
| Pending fixture | P | P% |
| Skipped | W | W% |
| No test written | Z | Z% |

## By priority
| Priority | Total | Verified | Failing | Pending fixture | Skipped | No test |
|---|---|---|---|---|---|---|
| P1 | ... | ... | ... | ... | ... | ... |
| P2 | ... | ... | ... | ... | ... | ... |
| P3 | ... | ... | ... | ... | ... | ... |

## Scenario detail
| ID | Title | Priority | Status | Note |
|---|---|---|---|---|
| CHK-001 | Customer completes checkout | P1 | ✅ Verified | 4.2s |
| CHK-002 | Checkout blocked on declined card | P2 | ✅ Verified | 2.1s |
| CHK-003 | Guest checkout | P2 | ❌ Failing | Locator not found |
| CHK-004 | Add to cart from wishlist | P2 | 🔧 Pending fixture | Missing: authenticated guest session |
| CHK-005 | Order history pagination | P3 | ⏭️ Skipped | — |
| CHK-006 | Save for later | P3 | ⚠️ No test | — |
```

---

## 5. What is not covered

List every scenario with status **Failing**, **Pending fixture**, **Skipped**, or **No test** grouped by priority:

> **P1 gaps (must fix):** none
> **P2 gaps:** CHK-003 failing (locator), CHK-004 pending fixture (authenticated guest session)
> **P3 gaps:** CHK-005 skipped, CHK-006 no test

---

## 6. Next steps

Based on the results, suggest the most important action:

- If any P1 is failing or missing → "Fix P1 gaps before anything else."
- If P1 is green but P2 has failures → "Investigate P2 failures: `<ID>` — `<reason>`."
- If any are **Pending fixture** → "Engineer action required: create the missing fixtures listed above. Then re-run `/rbmqa-tests <module>` to complete those tests."
- If any are **Skipped** → "Investigate why these tests are skipped — they may be hiding failures."
- If all tested scenarios pass but some have no test → "Write missing tests: run `/rbmqa-tests <module>`."
- If everything is green → "Full coverage. Nothing left to do for `<module>`."

Save the report to `reports/<module>-coverage.md`.
