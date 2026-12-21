#!/usr/bin/env node
/*
 * rbmqa-run helper: run the module on the developer's 1st product, re-run failures on the 2nd, 3rd, ... and merge.
 * READ-ONLY with respect to the Playwright and app repos; it only reads result files and writes the merged file.
 *
 *   node passes.js retry <results.json> <scenarios.json>
 *       Prints JSON { ids: [...], grep: "\\[ID1\\]|\\[ID2\\]" } — the tests that FAILED in this pass and may be retried on the
 *       next product (only scenarios whose "product" is "any"; tests tied to a catalog product would fail the same way again).
 *
 *   node passes.js merge <meta.json> <envKey>
 *       Reads runs[envKey].passes[] from the meta file, merges the pass result files in order and writes runs[envKey].mergedFile.
 *       A test's final status is "passed" if it passed on ANY product (the first one it passed on), otherwise its last failure.
 *       Every test (and every attempt) also carries "video" and "screenshot": paths, relative to the working folder, of the
 *       recording and the failure screenshot Playwright/the repo's recorder attached (null when there is none).
 *       Prints a one-line summary.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ANSI = /\u001b\[[0-9;]*m/g;
const ID_RE = /\[([A-Za-z0-9][A-Za-z0-9-]*)\]/;
const FAILED = new Set(['failed', 'timedOut', 'interrupted']);

function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }

/** Flatten a Playwright JSON report into [{ key, id, title, project, status, durationMs, error, reason }] */
function parseResults(report) {
  const out = [];
  (function walk(suite) {
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        const last = (t.results || [])[Math.max(0, (t.results || []).length - 1)] || {};
        const annotations = (last.annotations && last.annotations.length ? last.annotations : t.annotations) || [];
        const fixme = annotations.find((a) => a.type === 'fixme');
        let status;
        if (t.status === 'skipped') status = fixme ? 'fixme' : 'skipped';
        else if (t.status === 'expected' || t.status === 'flaky') status = 'passed';
        else status = last.status === 'timedOut' ? 'timedOut' : last.status === 'interrupted' ? 'interrupted' : 'failed';
        const message = last.error && last.error.message ? String(last.error.message).replace(ANSI, '').split('\n').find((l) => l.trim()) : null;
        const atts = (last.attachments || []).filter((a) => a.path);
        const video = (atts.find((a) => a.name === 'recording') || atts.find((a) => /^video\//.test(a.contentType || '')) || {}).path || null;
        // The built-in screenshot is a file (path); the repo's recorder (PW_RECORD) attaches it inline as base64 (body).
        const shot = (last.attachments || []).find((a) => a.name === 'screenshot') || {};
        const screenshot = shot.path || null;
        const screenshotBody = !shot.path && shot.body ? shot.body : null;
        const screenshotExt = /png/.test(shot.contentType || '') ? 'png' : 'jpg';
        const m = ID_RE.exec(spec.title);
        out.push({
          key: `${t.projectName || ''}|${spec.file || ''}|${spec.title}`,
          id: m ? m[1] : null,
          title: spec.title,
          project: t.projectName || '',
          status,
          durationMs: last.duration ?? null,
          error: message ? message.trim().slice(0, 300) : null,
          reason: fixme && fixme.description ? fixme.description : null,
          video,
          screenshot,
          screenshotBody,
          screenshotExt,
        });
      }
    }
    for (const s of suite.suites || []) walk(s);
  })({ suites: report.suites || [] });
  return out;
}

function scenarioList(file) {
  const j = readJson(file);
  return Array.isArray(j) ? j : j.scenarios || [];
}

function retry(resultsFile, scenariosFile) {
  const prod = new Map(scenarioList(scenariosFile).map((s) => [s.id, s.product]));
  const ids = [];
  for (const t of parseResults(readJson(resultsFile))) {
    if (FAILED.has(t.status) && t.id && prod.get(t.id) === 'any' && !ids.includes(t.id)) ids.push(t.id);
  }
  console.log(JSON.stringify({ ids, grep: ids.map((i) => `\\[${i}\\]`).join('|') }));
}

function merge(metaFile, envKey) {
  const meta = readJson(metaFile);
  const run = (meta.runs || []).find((r) => r.envKey === envKey);
  if (!run) { console.error(`no run with envKey "${envKey}" in ${metaFile}`); process.exit(2); }
  const passes = (run.passes || []).slice().sort((a, b) => a.pass - b.pass);
  if (!passes.length) { console.error(`run "${envKey}" has no passes`); process.exit(2); }

  const base = path.dirname(path.dirname(path.resolve(metaFile)));     // .results/<module>.meta.json -> working folder
  const rel = (p) => (p ? path.relative(base, p) : null);        // evidence paths relative to the working folder
  /** A screenshot that only exists inline in the results is written out as a real image file next to the recordings. */
  const shotFile = (pass, t) => {
    if (t.screenshot) return rel(t.screenshot);
    if (!t.screenshotBody) return null;
    const dir = path.join(base, '.results', `${meta.module}-${envKey}-p${pass}-artifacts`, 'screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${String(t.id || 'test').replace(/[^A-Za-z0-9._-]/g, '_')}-failure.${t.screenshotExt}`);
    fs.writeFileSync(file, Buffer.from(t.screenshotBody, 'base64'));
    return path.relative(base, file);
  };
  const merged = new Map();
  for (const p of passes) {
    const file = path.resolve(base, p.resultsFile);
    if (!fs.existsSync(file)) continue;                                // a pass that never wrote results contributes nothing
    for (const t of parseResults(readJson(file))) {
      const attempt = { pass: p.pass, productUrl: p.productUrl, status: t.status, error: t.error, video: rel(t.video), screenshot: shotFile(p.pass, t) };
      const cur = merged.get(t.key);
      if (!cur) {
        merged.set(t.key, { id: t.id, title: t.title, project: t.project, status: t.status, durationMs: t.durationMs, error: t.error, reason: t.reason, video: rel(t.video), screenshot: shotFile(p.pass, t), productUrl: p.productUrl, pass: p.pass, attempts: [attempt] });
      } else {
        cur.attempts.push(attempt);
        if (cur.status !== 'passed') {                                 // a pass never overrides a success; a later pass replaces a failure
          Object.assign(cur, { status: t.status, durationMs: t.durationMs, error: t.error, reason: t.reason, video: rel(t.video), screenshot: shotFile(p.pass, t), productUrl: p.productUrl, pass: p.pass });
        }
      }
    }
  }
  const tests = [...merged.values()];
  const stats = {};
  for (const t of tests) stats[t.status] = (stats[t.status] || 0) + 1;
  const outFile = path.resolve(base, run.mergedFile || `.results/${meta.module}.${envKey}.merged.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ module: meta.module, envKey, envUrl: run.envUrl, passes: passes.map(({ pass, productUrl }) => ({ pass, productUrl })), stats, tests }, null, 2) + '\n');
  console.log(`merged ${passes.length} pass(es), ${tests.length} test(s): ${Object.entries(stats).map(([k, v]) => `${v} ${k}`).join(', ')} -> ${path.relative(base, outFile)}`);
}

const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'retry' && a && b) retry(a, b);
else if (cmd === 'merge' && a && b) merge(a, b);
else {
  console.error('usage: node passes.js retry <results.json> <scenarios.json>\n       node passes.js merge <meta.json> <envKey>');
  process.exit(2);
}
