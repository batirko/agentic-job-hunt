#!/usr/bin/env node

/**
 * analyze-scan.mjs — What the scans have shown, and which experiments can be decided
 *
 * Reads the evidence the scanners log and the open experiments in
 * data/scan-experiments.yml, then reports each experiment's evidence against the
 * amount it needs. It never edits portals.yml: a person or an agent applies the
 * decision rule and records the result.
 *
 * Evidence:
 *   data/scan-runs.tsv     one row per search per run (both scanners)
 *   data/scan-history.tsv  every role seen, tagged with the query and experiment
 *   data/applications*.md  what happened to roles after they were queued
 *   data/outcomes.tsv      which companies replied
 *   data/pipeline.md       roles still waiting to be read
 *
 * Usage:
 *   node analyze-scan.mjs                       # everything
 *   node analyze-scan.mjs --exp E1              # one experiment
 *   node analyze-scan.mjs --since 2026-11-03    # ignore older runs
 *   node analyze-scan.mjs --note "text"         # record this round's insight
 *   node analyze-scan.mjs --note "text" --note-exp E1,E3   # tag the entry
 *   node analyze-scan.mjs --auto                # what both scanners run after a real run
 *   node analyze-scan.mjs --actions             # only the pending session actions
 *   node analyze-scan.mjs --check               # same, exit 1 when anything is pending
 *   node analyze-scan.mjs --sample-failed E2    # 10 roles an experiment's description check rejected
 *
 * Nothing here depends on anyone remembering to run it. Both scanners call
 * `--auto` at the end of every real run. It writes a stats entry for each run
 * that has none, prints the experiment status, and lists the SESSION ACTIONS
 * only a person or agent can do. That list is computed from saved state, so an
 * action nobody took shows up again after the next scan.
 *
 * Roles queued today are mostly unread. The report counts them separately and
 * holds an experiment back from READY while most of its roles are still unread,
 * because an unread role is not evidence against the search that found it.
 */

import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';
import { readScanRuns, readScanHistory, linkedinJobId, PIPELINE_PATH } from './scan-core.mjs';
import { parseTrackerAll } from './tracker-core.mjs';

const ROOT = process.cwd();
const EXPERIMENTS_PATH = 'data/scan-experiments.yml';
const INSIGHTS_PATH = 'data/scan-insights.md';
const OUTCOMES_PATH = 'data/outcomes.tsv';
const MAX_UNREAD_SHARE = 0.5;
const APPLIED_STATUSES = new Set(['✅', '📬', '🎯', '💰', '👻']);

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(`--${name}`); return i !== -1 ? args[i + 1] : null; };

// ── Loading ─────────────────────────────────────────────────────────

const NUMERIC = ['remote', 'pages_read', 'pages_cap', 'last_page_full', 'cards', 'rejected', 'generic',
  'generic_dropped', 'desc_checked', 'desc_pass', 'out_of_tier', 'kept', 'kept_sole', 'dup_history',
  'dup_run', 'new', 'gate_trial'];

function loadRuns() {
  const since = arg('since');
  return readScanRuns()
    .map((r) => {
      const row = { ...r };
      for (const c of NUMERIC) row[c] = Number(r[c]) || 0;
      row.newByPage = (r.new_by_page || '').split(',').filter((x) => x !== '').map(Number);
      return row;
    })
    .filter((r) => !since || r.date >= since);
}

const keyOf = (url) => { const id = linkedinJobId(url); return id ? `li:${id}` : url; };
const requestsOf = (r) => r.pages_read + r.desc_checked;
const sum = (rows, f) => rows.reduce((n, r) => n + f(r), 0);
const pct = (n, d) => (d > 0 ? `${Math.round((100 * n) / d)}%` : '–');
const per = (n, d) => (d > 0 ? (n / d).toFixed(2) : '–');
const distinct = (rows, f) => new Set(rows.map(f)).size;

function loadDownstream() {
  const trackerRows = existsSync('data/applications.md') ? parseTrackerAll(ROOT) : [];
  const byKey = new Map();
  for (const r of trackerRows) if (r.url) byKey.set(keyOf(r.url), r);

  const replied = new Set();
  if (existsSync(OUTCOMES_PATH)) {
    for (const l of readFileSync(OUTCOMES_PATH, 'utf-8').split('\n')) {
      if (!l || l.startsWith('#') || l.startsWith('report\t')) continue;
      const company = (l.split('\t')[1] || '').trim().toLowerCase();
      if (company) replied.add(company);
    }
  }

  const pending = new Set();
  if (existsSync(PIPELINE_PATH)) {
    for (const l of readFileSync(PIPELINE_PATH, 'utf-8').split('\n')) {
      if (!l.trim().startsWith('- [')) continue;
      const url = (l.match(/https?:\/\/[^\s|)\]]+/) || [])[0];
      if (url) pending.add(keyOf(url));
    }
  }

  const history = readScanHistory();
  const drained = new Set(history.filter((h) => h.status === 'drained').map((h) => keyOf(h.url)));
  return { byKey, replied, pending, drained, history };
}

/** Where a set of queued roles ended up. Roles are history rows with status `added`. */
function outcomeOf(roles, ds) {
  const out = { total: roles.length, evaluated: 0, fit35: 0, applied: 0, replied: 0, unread: 0, drained: 0 };
  for (const h of roles) {
    const key = keyOf(h.url);
    const t = ds.byKey.get(key);
    if (t) {
      out.evaluated++;
      if (Number(t.fit) >= 3.5) out.fit35++;
      if (/Applied \d{4}/.test(t.notes || '') || APPLIED_STATUSES.has(t.status)) out.applied++;
      if (ds.replied.has(String(t.company).toLowerCase())) out.replied++;
    } else if (ds.pending.has(key)) out.unread++;
    else if (ds.drained.has(key)) out.drained++;
  }
  out.unreadShare = out.total > 0 ? (out.unread + out.drained) / out.total : 0;
  return out;
}

// ── Output helpers ──────────────────────────────────────────────────

function table(headers, rows) {
  if (rows.length === 0) return '  (no rows)';
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (cells) => '  ' + cells.map((c, i) => String(c).padEnd(widths[i])).join('  ');
  return [line(headers), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

// ── Sections ────────────────────────────────────────────────────────

function latestRound(runs) {
  if (runs.length === 0) return 'No runs logged yet. Run a scan, then this report.';
  const latest = runs.map((r) => r.run_id).sort().at(-1);
  const rows = runs.filter((r) => r.run_id === latest);
  const li = rows.filter((r) => r.script === 'scan-linkedin');
  const boards = rows.filter((r) => r.script === 'scan');
  const lines = [`Latest run ${latest}`];
  if (li.length) {
    lines.push(`  LinkedIn: ${li.length} searches, ${sum(li, requestsOf)} requests, ${sum(li, (r) => r.cards)} cards, ${sum(li, (r) => r.new)} new roles, ended ${li[0].run_end}`);
  }
  if (boards.length) {
    lines.push(`  Boards:   ${boards.length} scanned, ${sum(boards, (r) => r.cards)} postings, ${sum(boards, (r) => r.new)} new roles`);
  }
  return lines.join('\n');
}

function queryTable(runs, ds) {
  const rows = runs.filter((r) => r.script === 'scan-linkedin' && r.mode === 'core');
  if (rows.length === 0) return '  (no standard LinkedIn searches logged yet)';
  const added = ds.history.filter((h) => h.status === 'added' && h.query && !h.exp);
  const queries = [...new Set(rows.map((r) => r.query))];
  const body = queries.map((q) => {
    const rs = rows.filter((r) => r.query === q);
    const o = outcomeOf(added.filter((h) => h.query === q), ds);
    return [q, rs.length, sum(rs, requestsOf), sum(rs, (r) => r.kept), pct(sum(rs, (r) => r.kept_sole), sum(rs, (r) => r.kept)),
      pct(sum(rs, (r) => r.dup_run), sum(rs, (r) => r.kept)), sum(rs, (r) => r.new), per(sum(rs, (r) => r.new), sum(rs, requestsOf)), o.evaluated, o.applied];
  });
  return table(['query', 'searches', 'requests', 'kept', 'sole', 'overlap', 'new', 'new/req', 'evaluated', 'applied'], body);
}

function locationTable(runs) {
  const rows = runs.filter((r) => r.script === 'scan-linkedin');
  const keys = [...new Set(rows.map((r) => `${r.location}${r.remote ? ' [remote]' : ''}`))];
  const body = keys.map((k) => {
    const rs = rows.filter((r) => `${r.location}${r.remote ? ' [remote]' : ''}` === k);
    return [k, sum(rs, requestsOf), sum(rs, (r) => r.cards), sum(rs, (r) => r.kept), sum(rs, (r) => r.new), per(sum(rs, (r) => r.new), sum(rs, requestsOf))];
  }).sort((a, b) => Number(b[5]) - Number(a[5]));
  return table(['location', 'requests', 'cards', 'kept', 'new', 'new/req'], body);
}

function boardHygiene(runs) {
  const rows = runs.filter((r) => r.script === 'scan');
  const ids = [...new Set(rows.map((r) => r.run_id))].sort();
  if (ids.length < 3) return '  (needs 3 board runs)';
  const recent = new Set(ids.slice(-3));
  const names = [...new Set(rows.map((r) => r.query))];
  const quiet = names.filter((n) => {
    const rs = rows.filter((r) => r.query === n && recent.has(r.run_id));
    return rs.length > 0 && sum(rs, (r) => r.cards) === 0;
  });
  const failing = names.filter((n) => rows.filter((r) => r.query === n && recent.has(r.run_id)).every((r) => r.run_end === 'error'));
  return `  Empty in the last 3 runs: ${quiet.join(', ') || 'none'}\n  Erroring in the last 3 runs: ${failing.join(', ') || 'none'}`;
}

// ── Experiments ─────────────────────────────────────────────────────

function tagged(history, id) {
  return history.filter((h) => h.status === 'added' && (h.exp || '').split('+').includes(id));
}

function evalDepth(e, runs) {
  const rows = runs.filter((r) => r.script === 'scan-linkedin' && r.mode !== 'trial' && e.locations.includes(r.location) && r.pages_cap >= 3);
  const runIds = [...new Set(rows.map((r) => r.run_id))].sort();
  const later = rows.filter((r) => r.run_id !== runIds[0]);
  const stats = (rs) => {
    const total = sum(rs, (r) => sum(r.newByPage, (n) => n));
    const late = sum(rs, (r) => r.newByPage.slice(2).reduce((a, b) => a + b, 0));
    return { total, late };
  };
  const all = stats(rows);
  const after = stats(later);
  const pageCols = [0, 1, 2, 3, 4, 5, 6].map((i) => sum(rows, (r) => r.newByPage[i] || 0));
  const capped = rows.filter((r) => r.pages_read === r.pages_cap && r.last_page_full === 1);
  const detail = [
    `  Runs with deep reads: ${runIds.length}`,
    `  New roles by page, all runs: ${pageCols.map((n, i) => `p${i + 1}:${n}`).join(' ')}`,
    `  Late share (page 3+), all runs: ${pct(all.late, all.total)} of ${all.total}`,
    `  Late share (page 3+), first run excluded: ${pct(after.late, after.total)} of ${after.total}  <- the figure the rule uses`,
    `  Searches that ended on a full last page: ${capped.length} of ${rows.length}`,
  ].join('\n');
  return { runs: runIds.length, have: after.total, unreadShare: 0, detail };
}

function evalOverlap(runs, ds) {
  const rows = runs.filter((r) => r.script === 'scan-linkedin' && r.mode === 'core');
  const added = ds.history.filter((h) => h.status === 'added' && h.query && !h.exp);
  const queries = [...new Set(rows.map((r) => r.query))];
  const body = queries.map((q) => {
    const rs = rows.filter((r) => r.query === q);
    const kept = sum(rs, (r) => r.kept);
    const sole = sum(rs, (r) => r.kept_sole);
    const o = outcomeOf(added.filter((h) => h.query === q), ds);
    const candidate = kept > 0 && sole / kept < 0.1 && o.applied === 0;
    return [q, pct(sole, kept), pct(sum(rs, (r) => r.dup_run), kept), per(sum(rs, (r) => r.new), sum(rs, requestsOf)), o.applied, candidate ? 'removal candidate' : ''];
  });
  const detail = table(['query', 'sole', 'overlap', 'new/req', 'applied', 'by the rule'], body);
  return { runs: distinct(rows, (r) => r.run_id), have: sum(rows, (r) => r.new), unreadShare: 0, detail };
}

function evalTagged(e, runs, ds) {
  const id = e.id;
  const roles = tagged(ds.history, id);
  const o = outcomeOf(roles, ds);
  const rows = e.evidence_from === 'gate_trial'
    ? runs.filter((r) => r.script === 'scan-linkedin' && r.gate_trial > 0)
    : runs.filter((r) => r.exp === id);
  const core = runs.filter((r) => r.script === 'scan-linkedin' && r.mode === 'core');
  const lines = [
    `  Runs: ${distinct(rows, (r) => r.run_id)}   New roles: ${roles.length}   Evaluated: ${o.evaluated} (fit 3.5+: ${o.fit35})   Applied: ${o.applied}   Replied: ${o.replied}   Unread: ${o.unread + o.drained} of ${o.total}`,
  ];
  if (e.evidence_from !== 'gate_trial') {
    const req = sum(rows, requestsOf);
    lines.push(`  Requests: ${req}   New per request: ${per(roles.length, req)}   (standard queries: ${per(sum(core, (r) => r.new), sum(core, requestsOf))})`);
    // Split a tagged experiment's table by location when it varies locations
    // (`split_by: location`), by query otherwise.
    const dim = e.split_by === 'location' ? 'location' : 'query';
    const keys = [...new Set(rows.map((r) => r[dim]))];
    const body = keys.map((k) => {
      const rs = rows.filter((r) => r[dim] === k);
      const rl = roles.filter((h) => (dim === 'query' ? h.query === k : h.searchLoc === `${k} [remote]` || h.searchLoc === k));
      const ro = outcomeOf(rl, ds);
      return [k, sum(rs, requestsOf), sum(rs, (r) => r.new), ro.evaluated, ro.applied];
    });
    lines.push(table([dim, 'requests', 'new', 'evaluated', 'applied'], body));
  }
  // A gate trial's rows are whole LinkedIn runs, so description reads in them
  // belong to other experiments. Only an experiment's own searches count.
  const checked = e.evidence_from === 'gate_trial' ? 0 : sum(rows, (r) => r.desc_checked);
  if (checked > 0) {
    const passed = sum(rows, (r) => r.desc_pass);
    const failed = ds.history.filter((h) => h.status === 'skipped_desc' && (h.exp || '').split('+').includes(id)).length;
    lines.push(`  Descriptions read: ${checked}   Passed: ${passed} (${pct(passed, checked)})   Requests per passed role: ${per(sum(rows, requestsOf), passed)}`);
    lines.push(`  Failed and logged as skipped_desc: ${failed}. Calibration: read 10 of them and record how many you would have evaluated.`);
  }
  return { runs: distinct(rows, (r) => r.run_id), have: roles.length, unreadShare: o.unreadShare, detail: lines.join('\n') };
}

function report(e, runs, ds) {
  const ev = e.kind === 'depth' ? evalDepth(e, runs)
    : e.kind === 'overlap' ? evalOverlap(runs, ds)
    : evalTagged(e, runs, ds);
  const needs = [];
  if (ev.runs < e.min_runs) needs.push(`${e.min_runs - ev.runs} more run(s)`);
  if (ev.have < e.min_new) needs.push(`${e.min_new - ev.have} more new roles`);
  if (e.needs_calibration) needs.push('calibration (see SESSION ACTIONS)');
  if (e.needs_review && ev.have > 0 && ev.unreadShare > MAX_UNREAD_SHARE) needs.push(`read the queue first (${pct(ev.unreadShare * 100, 100)} unread)`);
  const ready = e.status === 'open' && needs.length === 0;
  const head = e.status === 'decided'
    ? `${e.id} · ${e.title} — DECIDED ${e.decided_on}: ${e.decision}`
    : `${e.id} · ${e.title} — ${ready ? 'READY TO DECIDE' : `needs ${needs.join(', ')}`}  (runs ${ev.runs}/${e.min_runs}, evidence ${ev.have}/${e.min_new})`;
  const out = [head, ev.detail];
  if (ready) out.push(`  Rule:\n${String(e.rule).trimEnd().split('\n').map((l) => `    ${l}`).join('\n')}`);
  const brief = e.status === 'decided'
    ? `${e.id} decided: ${e.decision}`
    : `${e.id} ${ready ? 'READY TO DECIDE' : `open, needs ${needs.join(', ')}`} (runs ${ev.runs}/${e.min_runs}, evidence ${ev.have}/${e.min_new})`;
  return { text: out.join('\n'), ready, brief, e };
}

// ── Insights log ────────────────────────────────────────────────────

const INSIGHTS_HEAD = '# Scan insights\n\nOne entry per scan round, newest last. Stats entries (tagged `auto`) are written by the scanners after every real run. Entries with a written insight come from `node analyze-scan.mjs --note`.\nThe evidence behind each entry is in `data/scan-runs.tsv`; decisions live in `data/scan-experiments.yml`.\n';

/** Entries in the insights log: { date, run, tags }. `run` is '' for entries not tied to a run. */
function readEntries() {
  if (!existsSync(INSIGHTS_PATH)) return [];
  return [...readFileSync(INSIGHTS_PATH, 'utf-8').matchAll(/^### (\S+) · run (\S+)(?: · (.*))?$/gm)]
    .map((m) => ({ date: m[1], run: m[2] === 'none' ? '' : m[2], tags: m[3] || '' }));
}

const isAutoEntry = (e) => e.tags.trim() === 'auto';

function describeRun(rows) {
  const unit = rows[0].script === 'scan' ? 'boards' : 'searches';
  return `${rows[0].script}: ${rows.length} ${unit}, ${sum(rows, requestsOf)} requests, ${sum(rows, (r) => r.new)} new roles, ended ${rows[0].run_end}.`;
}

function appendEntry(header, body) {
  if (!existsSync(INSIGHTS_PATH)) writeFileSync(INSIGHTS_PATH, INSIGHTS_HEAD, 'utf-8');
  appendFileSync(INSIGHTS_PATH, `\n${header}\n\n${body.trim()}\n`, 'utf-8');
}

/** A stats entry for every logged run that has no entry yet. Safe to call twice. */
function appendAutoEntries(runs, readyIds) {
  const logged = new Set(readEntries().map((e) => e.run));
  const ids = [...new Set(runs.map((r) => r.run_id))].sort().filter((id) => !logged.has(id));
  for (const id of ids) {
    const rows = runs.filter((r) => r.run_id === id);
    const ready = readyIds.length ? `Ready to decide: ${readyIds.join(', ')}.` : 'No experiment ready to decide.';
    appendEntry(`### ${rows[0].date} · run ${id} · auto`, `${describeRun(rows)} ${ready}`);
  }
  return ids.length;
}

function addNote(runs, text) {
  const latest = runs.map((r) => r.run_id).sort().at(-1);
  const rows = runs.filter((r) => r.run_id === latest);
  const tags = (arg('note-exp') || '').split(',').map((s) => s.trim()).filter(Boolean);
  appendEntry(`### ${new Date().toISOString().slice(0, 10)} · run ${latest || 'none'}${tags.length ? ` · ${tags.join(', ')}` : ''}`,
    `${rows.length ? describeRun(rows) : 'No run logged.'}\n\n${text.trim()}`);
  console.log(`Recorded in ${INSIGHTS_PATH}`);
}

// ── Session actions ─────────────────────────────────────────────────

/**
 * What only a person or agent can do, computed from saved state. Because it is
 * recomputed on every call, an action skipped today is listed again after the
 * next scan instead of being lost with the session that skipped it.
 */
function pendingActions(results, runs, ds) {
  const actions = [];
  for (const r of results.filter((x) => x.ready)) {
    actions.push(`${r.e.id} is READY. Apply its rule (printed above), edit portals.yml, then set status: decided, decision and decided_on in ${EXPERIMENTS_PATH}. Report the change to the user, and name the commit or file to revert it.`);
  }
  for (const r of results.filter((x) => x.e.status === 'open' && x.e.needs_calibration)) {
    const failed = ds.history.filter((h) => h.status === 'skipped_desc' && (h.exp || '').split('+').includes(r.e.id)).length;
    if (failed >= 10) {
      actions.push(`${r.e.id} needs calibration (${failed} roles failed its description check). Run \`node analyze-scan.mjs --sample-failed ${r.e.id}\`, open each posting, and count how many you would have evaluated. Record the count with --note --note-exp ${r.e.id}. If 2 or more, loosen the check as the rule says. Then set needs_calibration: false.`);
    }
  }
  const latest = runs.map((r) => r.run_id).sort().at(-1);
  if (latest && !readEntries().some((e) => !isAutoEntry(e) && e.run && e.run >= latest)) {
    actions.push(`Record this round's insight: node analyze-scan.mjs --note "what surprised you, what you read, what you changed" --note-exp <ids>. The stats are already logged; the note is for what the numbers can't say.`);
  }
  return actions;
}

function printActions(actions) {
  console.log('SESSION ACTIONS — finish these before you report to the user');
  console.log('━'.repeat(60));
  if (actions.length === 0) { console.log('None pending.'); return; }
  console.log('(If another scanner runs after this one, act on the last list only.)');
  actions.forEach((a, i) => console.log(`${i + 1}. ${a}`));
  console.log('\nIn your closing message, say what you did for each, including any config you changed.');
}

function sampleFailed(id, ds) {
  const rows = ds.history.filter((h) => h.status === 'skipped_desc' && (h.exp || '').split('+').includes(id));
  const pick = [...rows].sort(() => Math.random() - 0.5).slice(0, 10);
  console.log(`${pick.length} of ${rows.length} roles ${id} rejected on their description:`);
  for (const h of pick) console.log(`  ${h.company} | ${h.title} | ${h.url}`);
}

// ── Main ────────────────────────────────────────────────────────────

function main() {
  const runs = loadRuns();
  const note = arg('note');
  if (note) { addNote(runs, note); return; }

  if (!existsSync(EXPERIMENTS_PATH)) {
    console.error(`${EXPERIMENTS_PATH} not found.`);
    process.exit(1);
  }
  const reg = yaml.load(readFileSync(EXPERIMENTS_PATH, 'utf-8'));
  const only = arg('exp')?.toUpperCase();
  const ds = loadDownstream();

  const sample = arg('sample-failed');
  if (sample) { sampleFailed(sample.toUpperCase(), ds); return; }

  const results = (reg.experiments || []).filter((e) => !only || e.id === only).map((e) => report(e, runs, ds));
  const readyIds = results.filter((r) => r.ready).map((r) => r.e.id);

  // After a real scan: log the stats, show where each experiment stands, list what is pending.
  if (args.includes('--auto')) {
    const added = appendAutoEntries(runs, readyIds);
    console.log(`\n${'━'.repeat(60)}\nScan evidence${added ? ` — ${added} stats entr${added === 1 ? 'y' : 'ies'} added to ${INSIGHTS_PATH}` : ''}`);
    console.log(latestRound(runs));
    results.forEach((r) => console.log(`  ${r.brief}`));
    console.log('');
    printActions(pendingActions(results, runs, ds));
    return;
  }

  if (args.includes('--actions') || args.includes('--check')) {
    const actions = pendingActions(results, runs, ds);
    printActions(actions);
    if (args.includes('--check') && actions.length > 0) process.exit(1);
    return;
  }

  console.log(`Scan analysis — ${new Date().toISOString().slice(0, 10)}${arg('since') ? `, runs since ${arg('since')}` : ''}`);
  console.log('━'.repeat(60));
  console.log(latestRound(runs));

  if (!only) {
    console.log('\nStandard queries (LinkedIn, core matrix)');
    console.log(queryTable(runs, ds));
    console.log('\nLocations (LinkedIn)');
    console.log(locationTable(runs));
    console.log('\nBoards');
    console.log(boardHygiene(runs));
  }

  console.log('\nExperiments');
  console.log('━'.repeat(60));
  for (const r of results) console.log(`\n${r.text}`);

  if (!only && reg.open_questions?.length) {
    console.log('\nOpen questions');
    for (const q of reg.open_questions) console.log(`  - ${q}`);
  }
  console.log('');
  printActions(pendingActions(results, runs, ds));
}

main();
