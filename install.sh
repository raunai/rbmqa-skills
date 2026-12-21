#!/usr/bin/env bash
# Install or update the rbmqa skills in ~/.claude/skills.
#
#   ./install.sh            install / update. Anything it replaces is moved to a backup folder, never deleted.
#   ./install.sh --check    only report whether your installed skills differ from this checkout (exit 1 if they do)
#   ./install.sh --lock     install, then make the installed skill files read-only
#
# Environment overrides (mostly for testing):
#   CLAUDE_SKILLS_DIR        where skills are installed   (default ~/.claude/skills)
#   CLAUDE_SKILLS_BACKUP_DIR where replaced copies go     (default ~/.claude/skills-backup)
#
# The backup folder must stay OUTSIDE the skills folder: Claude would load every SKILL.md it finds there as a skill.

set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}"
BACKUP_ROOT="${CLAUDE_SKILLS_BACKUP_DIR:-$HOME/.claude/skills-backup}"

MODE=install
LOCK=0
for arg in "$@"; do
  case "$arg" in
    --check) MODE=check ;;
    --lock)  LOCK=1 ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

case "$DEST" in
  ""|"/"|"$HOME") echo "Refusing to use '$DEST' as the skills folder." >&2; exit 2 ;;
esac
case "$BACKUP_ROOT/" in
  "$DEST"/*) echo "The backup folder must be outside the skills folder ($DEST)." >&2; exit 2 ;;
esac

skills=()
for dir in "$SRC"/rbmqa*/; do
  [ -f "$dir/SKILL.md" ] && skills+=("$(basename "$dir")")
done
if [ "${#skills[@]}" -eq 0 ]; then
  echo "No rbmqa* skill folders found next to install.sh ($SRC)." >&2
  exit 2
fi

new=(); changed=(); same=()
for name in "${skills[@]}"; do
  if [ ! -d "$DEST/$name" ]; then
    new+=("$name")
  elif diff -rq "$SRC/$name" "$DEST/$name" >/dev/null 2>&1; then
    same+=("$name")
  else
    changed+=("$name")
  fi
done

report() {
  [ "${#new[@]}" -gt 0 ]     && echo "  new:       ${new[*]}"
  [ "${#changed[@]}" -gt 0 ] && echo "  changed:   ${changed[*]}"
  [ "${#same[@]}" -gt 0 ]    && echo "  unchanged: ${same[*]}"
  return 0
}

if [ "$MODE" = check ]; then
  echo "Installed skills in $DEST compared with this checkout:"
  report
  if [ "${#new[@]}" -eq 0 ] && [ "${#changed[@]}" -eq 0 ]; then
    echo "Up to date."
    exit 0
  fi
  echo "Run ./install.sh to update."
  exit 1
fi

if [ "${#new[@]}" -eq 0 ] && [ "${#changed[@]}" -eq 0 ]; then
  echo "Already up to date ($DEST)."
  report
  [ "$LOCK" -eq 1 ] && NEED_LOCK=1 || exit 0
fi

mkdir -p "$DEST"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP="$BACKUP_ROOT/$STAMP"

for name in "${changed[@]+"${changed[@]}"}"; do
  mkdir -p "$BACKUP"
  mv "$DEST/$name" "$BACKUP/$name"
done
for name in "${new[@]+"${new[@]}"}" "${changed[@]+"${changed[@]}"}"; do
  [ -n "$name" ] || continue
  mkdir -p "$DEST/$name"
  cp -R "$SRC/$name/." "$DEST/$name/"
done

if [ "$LOCK" -eq 1 ]; then
  for name in "${skills[@]}"; do
    find "$DEST/$name" -type f -exec chmod 444 {} +
  done
fi

echo "Installed into $DEST"
report
[ -d "$BACKUP" ] && echo "Previous versions were moved to $BACKUP"
[ "$LOCK" -eq 1 ] && echo "Skill files are read-only. Run ./install.sh again to update them."
echo "No restart needed — type /rbmqa in Claude Code to verify."
