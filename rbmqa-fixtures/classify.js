#!/usr/bin/env node
/*
 * rbmqa-fixtures step 4: turn the JSON of a proof run into one outcome per test. READ-ONLY.
 *
 *   node classify.js <results.json> [--repo <repoDir>] [--touched <file> ...]
 *
 *   --repo     the Playwright repo, so locations are printed relative to it
 *   --touched  the fixture / helper / page-object files this run created or updated (repo-relative, from the guard's
 *              CREATED / UPDATED lines). Not the module's spec files.
 *
 * outcome:
 *   passed                 the test passed
 *   skipped                still test.fixme / skipped (nothing was proved)
 *   fixture-check-failed   a fixture threw an error starting "[fixture-check]": the fixture ITSELF is certainly at fault
 *                          (a flag that does not read back as set; a mock the page called but never matched; a mock the
 *                          test passed without using). The developer finishes it.
 *   failed-in-new-code     the test failed with the error raised inside one of the touched files (the AI diagnoses and repairs)
 *   failed                 the test failed somewhere else (the test body, the app, the product): the AI diagnoses
 *
 * `facts` lists the "fixture-check" annotations the fixtures record on every run, for example
 * "mockX: calls=0 hits=0" (the mock was never exercised — the test may have stopped before reaching it).
 * Output: JSON array [{ id, title, status, outcome, message, where, facts }]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ANSI = /\u001b\[[0-9;]*m/g;
const FAILED = new Set(['failed', 'timedOut', 'interrupted']);
const strip = (s) => String(s || '').replace(ANSI, '');

function tests(report) {
  const out = [];
  (function walk(suite) {
    for (const spec of suite.specs || []) for (const t of spec.tests || []) out.push({ spec, test: t });
    for (const s of suite.suites || []) walk(s);
  })({ suites: report.suites || [] });
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const file = args[0];
  if (!file || file.startsWith('--')) {
    console.error('usage: node classify.js <results.json> [--repo <repoDir>] [--touched <file> ...]');
    process.exit(2);
  }
  let repo = null;
  const touched = [];
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--repo') repo = args[++i];
    else if (args[i] === '--touched') { while (args[i + 1] && !args[i + 1].startsWith('--')) touched.push(args[++i].split(path.sep).join('/')); }
  }
  const rel = (f) => {
    if (!f) return null;
    const p = f.split(path.sep).join('/');
    return repo && p.startsWith(path.resolve(repo).split(path.sep).join('/') + '/') ? p.slice(path.resolve(repo).length + 1) : p;
  };
  const isTouched = (f) => !!f && touched.some((t) => f === t || f.endsWith('/' + t));

  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = [];
  for (const { spec, test } of tests(report)) {
    const result = (test.results || [])[(test.results || []).length - 1] || {};
    const status = result.status || test.status || 'unknown';
    const m = /^\s*\[([A-Za-z0-9][A-Za-z0-9-]*)\]/.exec(spec.title);
    const errors = (result.errors && result.errors.length ? result.errors : result.error ? [result.error] : []).map((e) => ({
      message: strip(e.message),
      file: rel(e.location && e.location.file),
      line: e.location && e.location.line,
    }));
    const facts = (result.annotations || test.annotations || []).filter((a) => a.type === 'fixture-check').map((a) => a.description);
    const first = errors[0] || null;

    let outcome;
    if (status === 'passed') outcome = 'passed';
    else if (status === 'skipped') outcome = 'skipped';
    else if (FAILED.has(status)) {
      if (errors.some((e) => e.message.includes('[fixture-check]'))) outcome = 'fixture-check-failed';
      else if (errors.some((e) => isTouched(e.file))) outcome = 'failed-in-new-code';
      else outcome = 'failed';
    } else outcome = 'failed';

    const pick = outcome === 'fixture-check-failed' ? errors.find((e) => e.message.includes('[fixture-check]'))
      : outcome === 'failed-in-new-code' ? errors.find((e) => isTouched(e.file))
      : first;
    rows.push({
      id: m ? m[1] : null,
      title: spec.title,
      status,
      outcome,
      message: pick ? pick.message.split('\n').find((l) => l.trim()) || '' : '',
      where: pick && pick.file ? `${pick.file}:${pick.line}` : null,
      facts,
    });
  }
  process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
}

main();
