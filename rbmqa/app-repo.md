# rbmqa — find the app repo

Shared by `rbmqa`, `rbmqa-scenarios` and `rbmqa-tests`. Every skill that says "find the app repo as in app-repo.md" follows this file — do not restate it elsewhere.

`<appDir>` is the git work tree of the **application** whose behaviour the scenarios describe (for example `estore-ui`). It is **not** the Playwright repo and not a test project.

- The scenario step reads it: grep and read **only inside `<appDir>`**, never in the other repos that happen to sit next to it, and write each scenario's `source` paths relative to it.
- The test-id step (`rbmqa-tests` step 2b) may add `data-testid` attributes to it — and nothing else.

It is resolved **once**, by `/rbmqa` at the start, and reused by every step in the same conversation. A phase that was started on its own (for example after `/resume`) and was not given one resolves it the same way.

The developer is asked **once per machine**: the answer is saved, and later runs find the repo by itself.

## The saved name

The name is saved in `~/.claude/rbmqa-config.json` as `{"appName": "<the name in the app's package.json>"}`. It lives outside `~/.claude/skills/` so updating the skills never deletes it.

Read it (prints nothing if it is not saved yet):
```bash
node -p "try{require(process.env.HOME+'/.claude/rbmqa-config.json').appName||''}catch(e){''}"
```
Save it (keeps any other keys in the file):
```bash
node -e "const f=process.env.HOME+'/.claude/rbmqa-config.json';let c={};try{c=require(f)}catch(e){}c.appName=process.argv[1];require('fs').writeFileSync(f,JSON.stringify(c,null,2)+'\n')" '<name>'
```

## 1. No saved name (first run on this machine) — ask once

Ask exactly this, so there is no confusion about which name is meant:

> "What is the application's name in its `package.json`? Open the `package.json` of the application these scenarios are about and give me the value of its **`"name"`** field — for example `estore-ui`. It can differ from the folder name. It is **not** the Playwright or test project (those are named `rh-playwright` or `rbmqa`)."

To help the developer answer, first show the git repos under the current folder with the `name` in each `package.json` (skipping `e2e-*` folders and Playwright test projects):
```bash
for d in . */; do [ -d "$d/.git" ] && [ -f "$d/package.json" ] || continue; case "$d" in e2e-*) continue;; esac; find "$d" -maxdepth 1 -name 'playwright.config.*' 2>/dev/null | grep -q . && continue; printf '%s\t"name": "%s"\n' "$d" "$(node -p "require('./$d/package.json').name" 2>/dev/null)"; done
```

Only letters, digits and `@ / . _ -` are accepted in the name. Anything else: ask again.

## 2. Find the folder

```bash
NAME='<name>'
find ~ -maxdepth 6 \( -name node_modules -o -name .git -o -name Library -o -name .claude -o -name .Trash \) -prune -o -name package.json -exec grep -l -F -e "\"name\": \"$NAME\"" -e "\"name\":\"$NAME\"" {} + 2>/dev/null
```
Each hit is a `package.json`; its folder is a candidate. Keep a candidate only if **all** of these hold, and drop the others without comment:
- the top-level `"name"` really equals `<name>` (`node -p "require('<folder>/package.json').name"`) — the search above can also match a nested field;
- the folder is a git work tree (it contains `.git`);
- it is **not** a Playwright test project (no `playwright.config.*`) and its folder name does not start with `e2e-`. Those are test repos: if the only hits are such folders, say so ("`<name>` is a test project, not the application") and ask for the application's name instead.

Then:
- **One** candidate → that is `<appDir>`.
- **Several** → show them (path, branch, uncommitted-file count) and ask which.
- **None** → say "I could not find a folder whose `package.json` has `"name": "<name>"` under your home folder." Ask for the correct name or for the folder path (then read the `"name"` from that folder's `package.json`).

## 3. Save and tell the developer

Save the name (first run, or when it changed). Then say:

> "App repo: `<appDir>` — found by the `package.json` name `<name>` (branch `<branch>`, `<n>` file(s) with uncommitted changes). The name is saved in `~/.claude/rbmqa-config.json`. To use a different application, say "change the app"."

## 4. Later runs

A saved name is **not asked again**: do step 2, then step 3's message (without saving).

## Changing the application

If the developer says to change the app, or the request clearly concerns another application, ask the step 1 question again, find it (step 2) and save the new name (step 3).

Keep `<appDir>` for the rest of the pipeline. The later steps do not ask again.
