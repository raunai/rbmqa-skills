#!/usr/bin/env node
/*
 * rbmqa-fixtures step 0: find the tests that are blocked by something a fixture, helper or page object could supply.
 * READ-ONLY. It reads the spec files of one module and prints JSON; it never changes anything.
 *
 *   node scan.js <repoDir> <module>          blocked tests that may need a fixture/helper/page object
 *   node scan.js <repoDir> <module> --all    every test.fixme, whatever its tag
 *
 * It understands both ways a test ends up marked test.fixme:
 *   tagged  test('[ID] title', async () => { test.fixme(true, '[mock] what is missing — needed for: …'); });
 *   legacy  test.fixme('[ID] title — missing: …', async () => {});          (older rbmqa runs: a title plus an empty body)
 *
 * Without --all it keeps tags fixture, mock and flag, and every legacy / untagged fixme (their reason has no tag, so the
 * skill reads it and decides). The tags page, unclear and env are not fixture problems and are only counted under "others".
 *
 * Output: { module, files: [...], blocked: [{ id, title, file, line, form, tag, reason }], others: { <tag>: <count> } }
 */
'use strict';
const fs = require('fs');
const path = require('path');

const FIXTURE_TAGS = new Set(['fixture', 'mock', 'flag']);

/** Blank out comments (keeping offsets and newlines) so a commented-out test.fixme is never found. */
function maskComments(src) {
  const out = src.split('');
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '"' || c === "'" || c === '`') {
      i = skipString(src, i);
    } else if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { out[i++] = ' '; }
    } else if (c === '/' && d === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      for (; i < stop; i++) if (src[i] !== '\n') out[i] = ' ';
    } else {
      i++;
    }
  }
  return out.join('');
}

/** Like maskComments, but also blanks the INSIDE of every string literal (quotes stay), so code-looking text in a string is never found. */
function maskStrings(src) {
  const out = src.split('');
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      const end = skipString(src, i);
      for (let k = i + 1; k < end - 1; k++) if (src[k] !== '\n') out[k] = ' ';
      i = end;
    } else {
      i++;
    }
  }
  return out.join('');
}

/** `i` is at an opening quote; returns the index just after the closing quote. */
function skipString(src, i) {
  const q = src[i];
  i++;
  while (i < src.length) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === q) return i + 1;
    i++;
  }
  return i;
}

/** Reads a string literal (or several joined with +) starting at i. Returns { value, end } or null. */
function readLiteral(src, i) {
  const skipWs = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  skipWs();
  let value = '';
  let any = false;
  for (;;) {
    const q = src[i];
    if (q !== '"' && q !== "'" && q !== '`') break;
    const end = skipString(src, i);
    value += unescape(src.slice(i + 1, end - 1));
    any = true;
    i = end;
    skipWs();
    if (src[i] !== '+') break;
    i++;
    skipWs();
  }
  return any ? { value, end: i } : null;
}

function unescape(s) {
  return s.replace(/\\(n|t|r|\\|'|"|`|\$)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' }[c] || c));
}

/** From the opening paren of a call, the index of the first top-level comma (or the closing paren). */
function firstArgEnd(src, i) {
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') { i = skipString(src, i) - 1; continue; }
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') { if (depth === 0) return i; depth--; }
    else if (c === ',' && depth === 0) return i;
  }
  return i;
}

function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

const idOf = (title) => { const m = /^\s*\[([A-Za-z0-9][A-Za-z0-9-]*)\]/.exec(title); return m ? m[1] : null; };
const tagOf = (reason) => { const m = /^\s*\[([a-z]+)\]/.exec(reason); return m ? m[1] : null; };

function scanFile(repoDir, file) {
  const raw = fs.readFileSync(file, 'utf8');
  const src = maskComments(raw);          // literals are read from this
  const code = maskStrings(src);          // calls are FOUND in this (no comments, no string contents)
  const rel = path.relative(repoDir, file).split(path.sep).join('/');
  const found = [];

  // every test('[ID] title' …) opener, so a runtime test.fixme can be tied to the test that contains it
  const openers = [];
  const openRe = /\btest(?:\.only)?\s*\(\s*(['"`])/g;
  for (let m; (m = openRe.exec(code));) {
    const lit = readLiteral(src, m.index + m[0].length - 1);
    if (lit) openers.push({ index: m.index, title: lit.value });
  }

  const re = /\btest\.fixme\s*\(/g;
  for (let m; (m = re.exec(code));) {
    const open = m.index + m[0].length;           // just after "("
    const line = lineOf(raw, m.index);
    const first = readLiteral(src, open);
    if (first) {
      // legacy: test.fixme('title', async () => {})
      found.push({ id: idOf(first.value), title: first.value, file: rel, line, form: 'legacy', tag: tagOf(first.value), reason: first.value });
      continue;
    }
    // tagged / runtime: test.fixme(<condition>, '<reason>') inside a test body
    const comma = firstArgEnd(src, open);
    const second = src[comma] === ',' ? readLiteral(src, comma + 1) : null;
    const reason = second ? second.value : '';
    const owner = [...openers].reverse().find((o) => o.index < m.index);
    found.push({
      id: owner ? idOf(owner.title) : null,
      title: owner ? owner.title : '',
      file: rel, line, form: 'tagged', tag: tagOf(reason), reason,
    });
  }
  return found;
}

function* specFiles(dir) {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) yield* specFiles(p);
    else if (/\.spec\.ts$/.test(ent.name)) yield p;
  }
}

function main() {
  const args = process.argv.slice(2);
  const all = args.includes('--all');
  const [repoDir, module] = args.filter((a) => a !== '--all');
  if (!repoDir || !module) {
    console.error('usage: node scan.js <repoDir> <module> [--all]');
    process.exit(2);
  }
  const dir = path.join(repoDir, 'tests', module);
  if (!fs.existsSync(dir)) {
    console.error(`${dir} does not exist`);
    process.exit(2);
  }
  const files = [...specFiles(dir)];
  const blocked = [];
  const others = {};
  for (const f of files) {
    for (const t of scanFile(repoDir, f)) {
      if (all || t.tag === null || FIXTURE_TAGS.has(t.tag)) blocked.push(t);
      else others[t.tag] = (others[t.tag] || 0) + 1;
    }
  }
  const rel = files.map((f) => path.relative(repoDir, f).split(path.sep).join('/'));
  process.stdout.write(JSON.stringify({ module, files: rel, blocked, others }, null, 2) + '\n');
}

main();
