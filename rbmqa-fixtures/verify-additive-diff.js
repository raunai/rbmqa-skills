#!/usr/bin/env node
/*
 * rbmqa guard for the fixture step: what it may change in the PLAYWRIGHT repo.
 *
 *   NEW files          only under tests/, helpers/ or pages/, and only .ts
 *   EXISTING files     only if you DECLARED them first, and then only by ADDING lines (no line removed or changed)
 *   the module's specs anything under tests/<module>/*.ts may be rewritten freely (they are the pipeline's own output)
 *   PROTECTED          tests/fixtures.ts and every file it imports (recording, auth profile, endpoint routing, failure
 *                      reports): never changed, never declared
 *   everything else    must be byte-identical to the snapshot — including work the developer already had uncommitted
 * It also fails if HEAD moved (something was committed) or a new file is staged.
 *
 *   node verify-additive-diff.js snapshot <repoDir> <stateDir>              (run BEFORE any edit)
 *   node verify-additive-diff.js declare  <repoDir> <stateDir> <file>...    (before updating an existing file: backs it up)
 *   node verify-additive-diff.js check    <repoDir> <stateDir> --module <module>   (after the edits; exit 0 = PASS)
 *   node verify-additive-diff.js restore  <repoDir> <stateDir> <file>...    (puts declared files back as they were)
 *
 * Only `snapshot`, `declare` and `restore` write anything, and only inside <stateDir> (and, for `restore`, the declared
 * files themselves). `check` is read-only. Nothing is ever staged, committed, stashed, reset or deleted.
 * Output lines: CREATED <file>, UPDATED <file> +<n>, SPEC <file>, NOTE …, VIOLATION <file> <why>, RESULT: PASS|FAIL.
 */
'use strict';
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALLOWED_DIRS = ['tests/', 'helpers/', 'pages/'];
const ROOT_FIXTURE = 'tests/fixtures.ts';

const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const posix = (p) => p.split(path.sep).join('/');

function git(dir, args, opts = {}) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
}

/** [{ xy, file }] from `git status --porcelain=v1 -z`, untracked files listed one by one. */
function status(dir) {
  const parts = git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0').filter(Boolean);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const xy = parts[i].slice(0, 2);
    const file = parts[i].slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') { i++; out.push({ xy, file }); continue; }
    out.push({ xy, file });
  }
  return out;
}

/** A content fingerprint that works for untracked, modified and clean files alike. */
function fingerprint(dir, file) {
  try { return sha1(fs.readFileSync(path.join(dir, file))); } catch { return 'absent'; }
}

/** tests/fixtures.ts plus every file it imports with a relative path: the machinery every spec depends on. */
function protectedFiles(dir) {
  const set = new Set([ROOT_FIXTURE]);
  let src = '';
  try { src = fs.readFileSync(path.join(dir, ROOT_FIXTURE), 'utf8'); } catch { return set; }
  const re = /from\s+['"](\.{1,2}\/[^'"]+)['"]/g;
  for (let m; (m = re.exec(src));) {
    const target = posix(path.normalize(path.join(path.dirname(ROOT_FIXTURE), m[1])));
    for (const cand of [target, `${target}.ts`, `${target}/index.ts`]) {
      if (fs.existsSync(path.join(dir, cand)) && fs.statSync(path.join(dir, cand)).isFile()) { set.add(cand); break; }
    }
  }
  return set;
}

const inAllowedDir = (f) => ALLOWED_DIRS.some((d) => f.startsWith(d)) && f.endsWith('.ts') && !f.split('/').includes('node_modules');

function loadState(stateDir) {
  const p = path.join(stateDir, 'state.json');
  if (!fs.existsSync(p)) die(`no snapshot in ${stateDir} — run "snapshot" first`);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}
const saveState = (stateDir, st) => fs.writeFileSync(path.join(stateDir, 'state.json'), JSON.stringify(st, null, 2) + '\n');
function die(msg) { console.error(msg); process.exit(2); }

function snapshot(dir, stateDir) {
  if (fs.existsSync(path.join(stateDir, 'state.json'))) die(`${stateDir} already holds a snapshot — use a new folder (a second snapshot would hide earlier edits)`);
  fs.mkdirSync(path.join(stateDir, 'backup'), { recursive: true });
  const files = {};
  for (const e of status(dir)) files[e.file] = { xy: e.xy, hash: fingerprint(dir, e.file) };
  saveState(stateDir, {
    head: git(dir, ['rev-parse', 'HEAD']).trim(),
    branch: git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(),
    protected: [...protectedFiles(dir)].sort(),
    files,
    declared: [],
  });
  console.log(`SNAPSHOT ok — ${Object.keys(files).length} file(s) were already changed or untracked and are left exactly as they are`);
}

function declare(dir, stateDir, list) {
  const st = loadState(stateDir);
  let bad = 0;
  for (const raw of list) {
    const f = posix(path.normalize(raw));
    const fail = (why) => { console.log(`REFUSED ${f} — ${why}`); bad++; };
    if (st.protected.includes(f)) { fail('protected: it is part of the shared recording/auth machinery'); continue; }
    if (!inAllowedDir(f)) { fail('only .ts files under tests/, helpers/ or pages/ may be updated'); continue; }
    if (!fs.existsSync(path.join(dir, f))) { fail('does not exist (create it as a new file instead)'); continue; }
    if (st.declared.includes(f)) { console.log(`DECLARED ${f} (already)`); continue; }
    const base = st.files[f];
    const now = fingerprint(dir, f);
    const stillOriginal = base ? base.hash === now : !status(dir).some((e) => e.file === f);
    if (!stillOriginal) { fail('has changed since the snapshot — declare a file BEFORE editing it'); continue; }
    const dest = path.join(stateDir, 'backup', f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(dir, f), dest);
    st.declared.push(f);
    console.log(`DECLARED ${f} (backed up)`);
  }
  saveState(stateDir, st);
  process.exit(bad ? 1 : 0);
}

/** Lines removed or changed between the backup and the current file; [] means only additions. Also counts additions. */
function addOnlyReport(backup, current) {
  let raw = '';
  try {
    raw = execFileSync('git', ['diff', '--no-index', '--no-color', '--no-ext-diff', '-U0', '--', backup, current], { encoding: 'utf8', maxBuffer: 1 << 28 });
  } catch (e) {
    if (e.status === 1) raw = e.stdout; else throw e;     // exit 1 just means "files differ"
  }
  const removed = [];
  let added = 0;
  let inHunk = false;
  for (const line of raw.split('\n')) {
    if (line.startsWith('@@')) { inHunk = true; continue; }
    if (!inHunk || line.startsWith('\\')) continue;
    if (line.startsWith('-')) removed.push(line.slice(1));
    else if (line.startsWith('+')) added++;
  }
  return { removed, added };
}

/**
 * Syntax check for the files we touched. Returns a function file -> error text | null, or null when nothing can parse here.
 * Tries the repo's own TypeScript JS API (5.x/6.x), then its esbuild (TypeScript 7 has no JS API, but the Playwright repo ships esbuild).
 */
function syntaxChecker(dir) {
  for (const base of [path.resolve(dir, 'node_modules', 'typescript'), process.env.RBMQA_TS_PATH && path.resolve(process.env.RBMQA_TS_PATH)].filter(Boolean)) {
    try {
      const ts = require(base);
      if (typeof ts.transpileModule === 'function') {
        return (f) => {
          const out = ts.transpileModule(fs.readFileSync(path.join(dir, f), 'utf8'), { reportDiagnostics: true, fileName: f, compilerOptions: { target: ts.ScriptTarget.ES2020 } });
          return out.diagnostics && out.diagnostics.length ? ts.flattenDiagnosticMessageText(out.diagnostics[0].messageText, ' ') : null;
        };
      }
    } catch { /* try the next */ }
  }
  const esbuild = path.resolve(dir, 'node_modules', '.bin', 'esbuild');
  if (fs.existsSync(esbuild)) {
    return (f) => {
      const r = spawnSync(esbuild, ['--loader=ts', '--log-level=error', '--log-limit=1'], { input: fs.readFileSync(path.join(dir, f)), encoding: 'utf8', maxBuffer: 1 << 26 });
      if (r.status === 0) return null;
      const msg = (r.stderr || '').split('\n').map((l) => l.replace(/\u001b\[[0-9;]*m/g, '').trim()).filter(Boolean);
      return (msg.find((l) => /error:/i.test(l)) || msg[0] || 'syntax error').replace(/^.*?(?:\[ERROR\]|error:)\s*/i, '');
    };
  }
  return null;
}

function check(dir, stateDir, module) {
  const st = loadState(stateDir);
  const violations = [];
  const v = (where, why) => violations.push(`${where} ${why}`);
  const touched = [];                                   // files whose syntax we check
  const lines = [];
  const modPrefix = module ? `tests/${module}/` : null;
  const prot = new Set(st.protected);

  if (git(dir, ['rev-parse', 'HEAD']).trim() !== st.head) v('(repo)', 'HEAD moved — something was committed or the branch changed');
  if (git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim() !== st.branch) v('(repo)', 'the branch changed');

  const seen = new Set();
  for (const e of status(dir)) {
    seen.add(e.file);
    const base = st.files[e.file];
    const declared = st.declared.includes(e.file);
    const isModuleSpec = modPrefix && e.file.startsWith(modPrefix) && e.file.endsWith('.ts');

    if (prot.has(e.file)) {
      if (!base || base.hash !== fingerprint(dir, e.file)) v(e.file, 'is protected (shared recording/auth machinery) and has been changed — not allowed');
      continue;
    }
    if (declared) {
      if (e.xy.trim() === 'D' || !fs.existsSync(path.join(dir, e.file))) { v(e.file, 'was deleted'); continue; }
      const { removed, added } = addOnlyReport(path.join(stateDir, 'backup', e.file), path.join(dir, e.file));
      if (removed.length) v(e.file, `an existing line was changed or removed (${removed.length} line(s); first: ${JSON.stringify(removed[0].trim().slice(0, 80))}) — updates may only add lines`);
      else { lines.push(`UPDATED ${e.file} +${added}`); touched.push(e.file); }
      continue;
    }
    if (isModuleSpec && e.xy !== 'D ' && e.xy !== ' D' && fs.existsSync(path.join(dir, e.file))) {
      if (!base || base.hash !== fingerprint(dir, e.file)) { lines.push(`SPEC ${e.file}`); touched.push(e.file); }
      continue;
    }
    if (base) {
      if (base.hash !== fingerprint(dir, e.file) || base.xy !== e.xy) v(e.file, 'was already modified/untracked before the run, was not declared, and has been changed — not allowed');
      continue;
    }
    if (e.xy === '??') {
      if (!inAllowedDir(e.file)) v(e.file, 'new file outside tests/, helpers/ and pages/ (or not .ts) — not allowed');
      else { lines.push(`CREATED ${e.file}`); touched.push(e.file); }
      continue;
    }
    v(e.file, `unexpected change (${e.xy.trim() || e.xy}) to a file that was not declared — only new files and declared add-only updates are allowed`);
  }

  // a declared file that is no longer "changed" but vanished, or a snapshot file that disappeared
  for (const f of st.declared) if (!fs.existsSync(path.join(dir, f))) v(f, 'was deleted');
  for (const [f, b] of Object.entries(st.files)) {
    if (!seen.has(f) && !fs.existsSync(path.join(dir, f)) && b.hash !== 'absent') v(f, 'was already present before the run and has been removed');
  }

  const parse = syntaxChecker(dir);
  if (parse) {
    for (const f of touched) {
      const err = parse(f);
      if (err) v(f, `does not parse: ${err}`);
    }
  } else {
    lines.push('NOTE syntax check SKIPPED — neither TypeScript (JS API) nor esbuild found in the Playwright repo (set RBMQA_TS_PATH). Run `npx tsc --noEmit` before relying on these files.');
  }

  lines.sort();
  for (const l of lines) console.log(l);
  for (const x of violations) console.log(`VIOLATION ${x}`);
  console.log(violations.length ? `RESULT: FAIL (${violations.length} violation(s))` : `RESULT: PASS (${touched.length} file(s) created or changed)`);
  return violations.length === 0;
}

function restore(dir, stateDir, list) {
  const st = loadState(stateDir);
  let bad = 0;
  for (const raw of list) {
    const f = posix(path.normalize(raw));
    if (!st.declared.includes(f)) { console.log(`REFUSED ${f} — it was never declared, so there is no backup to restore`); bad++; continue; }
    fs.copyFileSync(path.join(stateDir, 'backup', f), path.join(dir, f));
    console.log(`RESTORED ${f}`);
  }
  process.exit(bad ? 1 : 0);
}

const argv = process.argv.slice(2);
const cmd = argv[0];
const dir = argv[1];
const stateDir = argv[2];
const rest = argv.slice(3);
const usage = 'usage: node verify-additive-diff.js snapshot|declare|check|restore <repoDir> <stateDir> [files… | --module <module>]';
if (!['snapshot', 'declare', 'check', 'restore'].includes(cmd) || !dir || !stateDir) die(usage);
try { git(dir, ['rev-parse', '--is-inside-work-tree']); } catch { die(`${dir} is not a git work tree`); }

if (cmd === 'snapshot') snapshot(dir, stateDir);
else if (cmd === 'declare') declare(dir, stateDir, rest);
else if (cmd === 'restore') restore(dir, stateDir, rest);
else {
  const mi = rest.indexOf('--module');
  process.exit(check(dir, stateDir, mi >= 0 ? rest[mi + 1] : null) ? 0 : 1);
}
