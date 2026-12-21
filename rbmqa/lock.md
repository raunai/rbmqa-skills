# rbmqa module lock

Shared by `rbmqa`, `rbmqa-scenarios`, `rbmqa-tests`, `rbmqa-run` and `rbmqa-coverage`. Every skill that says "follow lock.md" follows this file — do not restate it elsewhere.

**The lock lives at one fixed place: `$HOME/.claude/rbmqa-locks/<module>`** (user level). It never depends on the folder a session was started in. Acquiring, checking, taking over and releasing a lock all use **exactly this absolute path** — never a relative one. Everything else rbmqa saves (`scenarios/`, `.results/`, `reports/`) is still relative to the folder the developer started the pipeline in.

---

## 1. Why

One pipeline per module at a time: two sessions writing tests or running the suite for the same module would overwrite each other. Different modules never conflict — each has its own scenarios, tests, results, artifacts folder and lock — so several `/rbmqa` runs for different modules can run side by side in separate terminals.

The lock has to be visible to **every** session on the machine. That is why it is not kept in the folder a session started in: two sessions started from different folders would not see each other's lock, yet both write the same `tests/<module>/` in the Playwright repo.

There is no other saved state. To see how far a module got, look at what exists on disk (`scenarios/<module>.md`, `tests/<module>/`, `.results/<module>.meta.json`, `reports/<module>-coverage.md`).

## 2. Acquire

`mkdir` is atomic — it fails if the directory already exists:
```bash
mkdir -p "$HOME/.claude/rbmqa-locks" && mkdir "$HOME/.claude/rbmqa-locks/<module>" 2>/dev/null && { echo "$(whoami)@$(hostname) $(date -u +%Y-%m-%dT%H:%M:%SZ)"; echo "folder=$(pwd)"; } > "$HOME/.claude/rbmqa-locks/<module>/owner" && echo ACQUIRED || echo HELD
```
The `owner` file holds who took the lock, when, and the folder that session was started in.

- `ACQUIRED` → proceed.
- `HELD` → read `$HOME/.claude/rbmqa-locks/<module>/owner` and tell the developer:
  > "`<module>` is locked by `<owner>` since `<time>` (that session was started in `<folder>`). If that session is still running, wait for it. If it was closed or crashed, I can take over."

  Ask whether to take over. **Do not touch the lock without an explicit yes.** On yes:
  ```bash
  rm -r "$HOME/.claude/rbmqa-locks/<module>" && mkdir "$HOME/.claude/rbmqa-locks/<module>" && { echo "$(whoami)@$(hostname) $(date -u +%Y-%m-%dT%H:%M:%SZ)"; echo "folder=$(pwd)"; } > "$HOME/.claude/rbmqa-locks/<module>/owner"
  ```
  On no → stop. Nothing else is changed.

## 3. Who holds it

- `/rbmqa` acquires the lock in Step 0 and keeps it for the whole pipeline. The phase skills it calls do **not** acquire it again.
- A phase skill run outside a `/rbmqa` pipeline (for example after `/resume`, when you ask for just one phase) acquires it at the start and releases it when it finishes.

## 4. Release

When `/rbmqa` finishes, when the developer says to stop or pause, or when a standalone phase finishes — release it from **the same place it was taken**:
```bash
rm -r "$HOME/.claude/rbmqa-locks/<module>"
```
Because the path is absolute, it does not matter which folder the shell is in when this runs. A session that is closed or crashes leaves its lock behind — that is why a new session asks before taking over (§2).

Older versions kept the lock in a hidden `.rbmqa-locks/` folder inside the start folder. Those are no longer read; if you find one, it is safe to delete.

## 5. Parallel-run safety (what is isolated, what is shared)

| Resource | Isolation |
|---|---|
| The lock | `$HOME/.claude/rbmqa-locks/<module>` — one place, shared by every session of this user on this machine |
| `scenarios/<module>.*`, `tests/<module>/`, `.results/<module>.*`, `reports/<module>-coverage.md` | Per module — no conflict |
| Playwright artifacts (traces, videos, screenshots) | `rbmqa-run` sets `PW_OUTPUT_DIR=.results/<module>-<envKey>-p<pass>-artifacts`. Playwright **wipes its output dir at the start of every run**, so without this, two runs in the same repo delete each other's artifacts |
| Playwright repo clone | Shared. Cloning is guarded in `rbmqa-tests` Step 1 |
| Browsers | Every run opens its own headed windows. With several runs in parallel, lower `--workers` |
