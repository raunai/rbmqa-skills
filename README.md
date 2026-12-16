# rbmqa Skills

Claude skills for E2E test automation using Playwright. Takes a plain-language prompt and produces scenarios, writes tests, runs them, and generates a coverage report.

## Skills

| Skill | Command | What it does |
|---|---|---|
| `rbmqa` | `/rbmqa <prompt>` | Master pipeline — runs all 4 steps in sequence |
| `rbmqa-scenarios` | `/rbmqa-scenarios <module> <request>` | Generates scenarios only |
| `rbmqa-tests` | `/rbmqa-tests <module>` | Writes Playwright tests from approved scenarios |
| `rbmqa-conventions` | _(loaded automatically)_ | Hard rules every test must follow |
| `rbmqa-run` | `/rbmqa-run <module>` | Runs the test suite for a module |
| `rbmqa-coverage` | `/rbmqa-coverage <module>` | Generates a coverage report |

## Setup

1. Clone this repo:
   ```bash
   git clone https://github.com/raunai/rbmqa-skills.git
   ```

2. Copy the 6 skill folders into `~/.claude/skills/`:
   ```bash
   cp -r rbmqa-skills/rbmqa* ~/.claude/skills/
   ```

3. (Recommended) Make them read-only so Claude cannot accidentally edit them:
   ```bash
   chmod 444 ~/.claude/skills/rbmqa*/SKILL.md
   ```

4. Open Claude Code CLI or Claude Desktop — no restart needed. Type `/rbmqa` to verify.

## Updating

Pull the latest version and re-copy:
```bash
cd rbmqa-skills && git pull && cp -r rbmqa* ~/.claude/skills/
```

## Contributing

Changes to the core skills must go through a pull request and be approved by a maintainer before merging to `main`. Do not edit skill files directly on your local machine and expect those changes to be shared — only changes merged to `main` are the canonical version.
