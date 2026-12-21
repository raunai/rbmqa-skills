#!/usr/bin/env node
/*
 * rbmqa guard: the ONLY change the test writer may make to the app source is ADDING data-testid attributes.
 *
 * This script is READ-ONLY. It never modifies, stages, commits or reverts anything.
 *
 *   node verify-testid-diff.js snapshot <appDir> > baseline.json   (run BEFORE any edit)
 *   node verify-testid-diff.js check <appDir> baseline.json        (run AFTER the edits)
 *
 * `check` exits 0 only if everything that changed since the snapshot is a pure data-testid insertion:
 *   - HEAD did not move (nothing was committed) and nothing was staged
 *   - no file that was already modified/untracked at snapshot time was touched
 *   - no new, deleted or renamed file; changed files are only .tsx/.jsx under src/
 *   - every changed line either (a) is a new line that holds nothing but one data-testid="…" attribute, or
 *     (b) equals the original line plus data-testid="…" attributes and NOTHING else (no reformatting, no text change,
 *     existing test ids kept as they were)
 *   - every new id is kebab-case, used exactly once in src/, and the file still parses (when TypeScript is installed)
 * Violations are printed one per line (file:line reason). Exit code 1 = at least one violation.
 */
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ID_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const ATTR_RE = /data-testid="([a-z0-9-]+)"/g;
const OWN_LINE_RE = /^\s*data-testid="([a-z0-9-]+)"\s*$/;
const ALLOWED_EXT = /\.(tsx|jsx)$/;

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
}
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

/** [{ xy, file, orig }] from `git status --porcelain=v1 -z`, untracked files listed individually. */
function status(dir) {
  const raw = git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const parts = raw.split('\0').filter(Boolean);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const xy = parts[i].slice(0, 2);
    const file = parts[i].slice(3);
    let orig = null;
    if (xy[0] === 'R' || xy[0] === 'C') orig = parts[++i];
    out.push({ xy, file, orig });
  }
  return out;
}

function fingerprint(dir, entry) {
  if (entry.xy === '??') {
    try { return sha1(fs.readFileSync(path.join(dir, entry.file))); } catch { return 'unreadable'; }
  }
  try { return sha1(git(dir, ['diff', 'HEAD', '--no-color', '--no-ext-diff', '--', entry.file])); } catch { return 'nodiff'; }
}

function snapshot(dir) {
  const files = {};
  for (const e of status(dir)) files[e.file] = { xy: e.xy, hash: fingerprint(dir, e) };
  return {
    head: git(dir, ['rev-parse', 'HEAD']).trim(),
    branch: git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(),
    files,
  };
}

/** Parse `git diff -U0` into hunks: { newStart, removed: [], added: [] } */
function hunks(dir, file) {
  const raw = git(dir, ['diff', '-U0', 'HEAD', '--no-color', '--no-ext-diff', '--', file]);
  const res = [];
  let cur = null;
  for (const line of raw.split('\n')) {
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (m) { cur = { newStart: Number(m[1]), removed: [], added: [] }; res.push(cur); continue; }
    if (!cur) continue;
    if (line.startsWith('\\')) continue;              // "\ No newline at end of file"
    if (line.startsWith('-')) cur.removed.push(line.slice(1));
    else if (line.startsWith('+')) cur.added.push(line.slice(1));
  }
  return res;
}

const ids = (s) => [...s.matchAll(ATTR_RE)].map((m) => m[1]);
const strip = (s) => s.replace(/ ?data-testid="[a-z0-9-]+"/g, '');

/** Is `after` exactly `before` + data-testid attribute(s)? Existing ids must survive unchanged. */
function isPureInsertion(before, after) {
  const b = ids(before), a = ids(after);
  const rest = [...a];
  for (const id of b) {                                 // multiset: every id already on the line must still be there
    const k = rest.indexOf(id);
    if (k < 0) return false;
    rest.splice(k, 1);
  }
  if (rest.length === 0) return false;                  // nothing was added
  return strip(after) === strip(before);
}

function countInSrc(dir, id) {
  const needle = `data-testid="${id}"`;
  let n = 0;
  (function walk(d) {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/\.(tsx|ts|jsx|js)$/.test(ent.name)) {
        const txt = fs.readFileSync(p, 'utf8');
        let i = -1;
        while ((i = txt.indexOf(needle, i + 1)) !== -1) n++;
      }
    }
  })(path.join(dir, 'src'));
  return n;
}

/** Returns { ts } or { why } — the syntax check needs the app's own TypeScript (5.x/6.x JS API; 7.x has none). */
function loadTs(dir) {
  const tried = [];
  for (const base of [path.resolve(dir, 'node_modules', 'typescript'), process.env.RBMQA_TS_PATH && path.resolve(process.env.RBMQA_TS_PATH)].filter(Boolean)) {
    try {
      const ts = require(base);
      if (typeof ts.transpileModule === 'function') return { ts };
      tried.push(`${base} has no transpileModule (TypeScript ${ts.version || '?'})`);
    } catch (e) {
      tried.push(`${base}: ${String(e.code || e.message).slice(0, 60)}`);
    }
  }
  return { why: tried.length ? tried.join('; ') : 'no typescript found' };
}

function check(dir, base) {
  const violations = [];
  const added = [];
  const v = (where, why) => violations.push(`${where} ${why}`);

  if (git(dir, ['rev-parse', 'HEAD']).trim() !== base.head) v('(repo)', 'HEAD moved — something was committed or the branch changed');

  const { ts, why: tsWhy } = loadTs(dir);
  const changed = [];
  for (const e of status(dir)) {
    const was = base.files[e.file];
    if (was) {
      if (was.xy !== e.xy || was.hash !== fingerprint(dir, e)) v(e.file, 'was already modified/untracked before the run and has been changed — not allowed');
      continue;                                          // pre-existing local work: left exactly as it was
    }
    if (e.xy !== ' M') { v(e.file, `unexpected change (${e.xy.trim() || e.xy}) — only unstaged modifications of existing files are allowed`); continue; }
    if (!ALLOWED_EXT.test(e.file) || !e.file.split('/').includes('src')) { v(e.file, 'not a .tsx/.jsx file under src/ — not allowed'); continue; }
    changed.push(e.file);
  }

  for (const file of changed) {
    for (const h of hunks(dir, file)) {
      const line = h.newStart;
      if (h.removed.length === 0) {
        h.added.forEach((a, i) => {
          const m = OWN_LINE_RE.exec(a);
          if (!m) v(`${file}:${line + i}`, `added line is not only a data-testid attribute: ${JSON.stringify(a.trim().slice(0, 80))}`);
          else added.push({ id: m[1], where: `${file}:${line + i}` });
        });
      } else if (h.removed.length !== h.added.length) {
        v(`${file}:${line}`, `lines were added/removed unevenly (${h.removed.length} removed, ${h.added.length} added)`);
      } else {
        h.added.forEach((a, i) => {
          if (!isPureInsertion(h.removed[i], a)) v(`${file}:${line + i}`, 'line changed by more than adding data-testid');
          else {
            const before = ids(h.removed[i]);
            const rest = [...ids(a)];
            before.forEach((id) => rest.splice(rest.indexOf(id), 1));
            rest.forEach((id) => added.push({ id, where: `${file}:${line + i}` }));
          }
        });
      }
    }
    if (ts) {
      const src = fs.readFileSync(path.join(dir, file), 'utf8');
      const out = ts.transpileModule(src, { reportDiagnostics: true, fileName: file, compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2020 } });
      if (out.diagnostics && out.diagnostics.length) v(file, `no longer parses: ${ts.flattenDiagnosticMessageText(out.diagnostics[0].messageText, ' ')}`);
    }
  }

  const seen = new Map();
  for (const a of added) {
    if (!ID_RE.test(a.id)) v(a.where, `id "${a.id}" is not kebab-case (a-z, 0-9, single dashes)`);
    seen.set(a.id, (seen.get(a.id) || 0) + 1);
  }
  for (const [id, times] of seen) {
    const total = countInSrc(dir, id);
    if (times > 1 || total !== 1) v(`id "${id}"`, `must be used exactly once in src/ (added ${times}×, ${total} occurrence(s) now)`);
  }

  for (const a of added) console.log(`ADDED ${a.id} ${a.where}`);
  if (!ts) console.log(`NOTE syntax check SKIPPED — ${tsWhy}. Tell the developer the edited files were not parsed; they must build/lint before committing.`);
  for (const x of violations) console.log(`VIOLATION ${x}`);
  console.log(violations.length ? `RESULT: FAIL (${violations.length} violation(s))` : `RESULT: PASS (${added.length} data-testid attribute(s) added)`);
  return violations.length === 0;
}

const [cmd, dir, baseFile] = process.argv.slice(2);
if (!cmd || !dir || (cmd === 'check' && !baseFile) || !['snapshot', 'check'].includes(cmd)) {
  console.error('usage: node verify-testid-diff.js snapshot <appDir> > baseline.json\n       node verify-testid-diff.js check <appDir> baseline.json');
  process.exit(2);
}
try {
  git(dir, ['rev-parse', '--is-inside-work-tree']);
} catch {
  console.error(`${dir} is not a git work tree`);
  process.exit(2);
}
if (cmd === 'snapshot') {
  process.stdout.write(JSON.stringify(snapshot(dir), null, 2) + '\n');
} else {
  process.exit(check(dir, JSON.parse(fs.readFileSync(baseFile, 'utf8'))) ? 0 : 1);
}
