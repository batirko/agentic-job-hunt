#!/usr/bin/env node
/**
 * analyze-scoring.mjs — Is the scoring calibrated?
 *
 * Answers one question: does a score assigned BEFORE applying predict whether
 * the company starts a real conversation? Joins the applied cohort in
 * data/applications.md against the recorded contacts in data/outcomes.tsv.
 *
 * This is deliberately separate from analyze-patterns.mjs. That script asks
 * "which kinds of role reject me"; this one asks "are my own numbers any good".
 *
 * The denominator is every application actually sent. The numerator is every
 * one with a row in outcomes.tsv — absence there means no contact, which is
 * why the file only records what happened.
 *
 * Conversations the company started are held out of both. A recruiter who
 * reaches out first never saw the score, so an inbound row answers a different
 * question than the one this script asks, and leaving it in the denominator
 * inflates every rate below. They get their own block in the report instead.
 *
 * A second section asks whether recent applications are replying less than
 * older ones did, split by where the role is: the home country, remote, or
 * abroad. A drop confined to one region points at a cause the score bands
 * can't show, such as work permits or a market slowdown in that region.
 *
 * Run: node analyze-scoring.mjs                 (human-readable)
 *      node analyze-scoring.mjs --json          (machine-readable)
 *      node analyze-scoring.mjs --min-age 14    (only applications older than N days)
 *      node analyze-scoring.mjs --with-inbound  (fold inbound rows back in)
 *      node analyze-scoring.mjs --window 30     (recent period for the region section, default 60 days)
 */

import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';
import { normalizeStatus } from './states-core.mjs';
import {
  parseTracker, parseTrackerAll, resolveTrackerPath, effectiveAppliedDate, inboundContact,
} from './tracker-core.mjs';
import { normalizeLocation, CITY_TO_COUNTRY, PROFILE_PATH } from './scan-core.mjs';

const CAREER_OPS = dirname(fileURLToPath(import.meta.url));
const APPS_FILE = resolveTrackerPath(CAREER_OPS);
const OUTCOMES_FILE = join(CAREER_OPS, 'data/outcomes.tsv');

// Statuses that mean an application actually went out. 'evaluated' and 'skip'
// never left the building, and 'discarded' covers reqs that closed or that he
// withdrew from, which is not a company decision about him.
const APPLIED_STATUSES = new Set([
  'applied', 'responded', 'interview', 'offer', 'rejected', 'ignored',
]);

// Bands are wider than the scores' own precision on purpose. With a couple of
// dozen positive events, 0.1-wide buckets would report noise as structure.
const BANDS = [
  { label: '<3.0',    lo: 0,   hi: 3   },
  { label: '3.0-3.4', lo: 3,   hi: 3.5 },
  { label: '3.5-3.9', lo: 3.5, hi: 4   },
  { label: '4.0-4.4', lo: 4,   hi: 4.5 },
  { label: '4.5+',    lo: 4.5, hi: 99  },
];

const SCORES = ['priority', 'fit', 'odds'];

// --- CLI ---
const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
const withInbound = args.includes('--with-inbound');
const minAgeIdx = args.indexOf('--min-age');
const MIN_AGE = minAgeIdx !== -1 ? parseInt(args[minAgeIdx + 1], 10) || 0 : 0;
const windowIdx = args.indexOf('--window');
const WINDOW = windowIdx !== -1 ? parseInt(args[windowIdx + 1], 10) || 60 : 60;

// --- outcomes.tsv ---

/**
 * Parse data/outcomes.tsv into a lookup.
 *
 * Keyed on company + evaluation date, NOT on the report number. Report numbers
 * are not unique in practice — concurrent sessions have handed the same number
 * to different companies (26 covers three rows, 48 covers three more), so a
 * report-number join silently attaches a contact to the wrong application and
 * inflates every rate downstream. The report column is kept for humans and is
 * cross-checked below.
 */
export function parseOutcomes(file) {
  if (!existsSync(file)) return { byCompanyDate: new Map(), rows: [] };

  const byCompanyDate = new Map();
  const rows = [];

  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const cells = line.split('\t').map(c => c.trim());
    if (cells[0] === 'report') continue; // header

    const [report, company, date, firstContact, stagesPassed, furthestStage, outcome, reason] = cells;
    if (!company) continue;

    const row = {
      report: parseInt(report, 10) || null,
      company, date,
      firstContact: firstContact || null,
      stagesPassed: parseInt(stagesPassed, 10) || 0,
      furthestStage: furthestStage || null,
      outcome: outcome || null,
      reason: reason || null,
    };
    rows.push(row);
    byCompanyDate.set(`${company}|${date}`, row);
  }
  return { byCompanyDate, rows };
}

const matchOutcome = (entry, outcomes) =>
  outcomes.byCompanyDate.get(`${entry.company}|${entry.date}`) || null;

// --- statistics ---

const pearson = (xs, ys) => {
  const n = xs.length;
  if (n < 2) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx, b = ys[i] - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  return dx && dy ? num / Math.sqrt(dx * dy) : 0;
};

/**
 * Wilson score interval — the right one for a proportion built from a handful
 * of events. The normal approximation returns negative lower bounds at these
 * counts, which would read as a real number and isn't one.
 */
const wilson = (k, n) => {
  if (!n) return [0, 0];
  const z = 1.96, p = k / n;
  const d = 1 + (z * z) / n;
  const centre = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (centre - margin) / d), Math.min(1, (centre + margin) / d)];
};

const rate = (rows) => {
  const k = rows.filter(r => r.contact).length;
  const [lo, hi] = wilson(k, rows.length);
  return { n: rows.length, k, rate: rows.length ? k / rows.length : 0, lo, hi };
};

// --- cohort ---

export function buildCohort({ appsFile = null, outcomesFile = OUTCOMES_FILE, today = new Date() } = {}) {
  const outcomes = parseOutcomes(outcomesFile);
  const cohort = [];

  // The cohort is every application that was SENT, and a sent application ends
  // up archived the moment it is rejected or retired. Read both files, or the
  // calibration runs on the few rows still open and reports noise as structure.
  // `appsFile` overrides that for tests, which supply one fixture file.
  const rows = appsFile ? parseTracker(appsFile) : parseTrackerAll(CAREER_OPS);
  for (const entry of rows) {
    const status = normalizeStatus(entry.status) || 'evaluated';
    if (!APPLIED_STATUSES.has(status)) continue;

    const sent = effectiveAppliedDate(entry.notes, entry.date);
    const outcome = matchOutcome(entry, outcomes);
    const source = inboundContact(entry.notes);

    cohort.push({
      num: entry.num,
      company: entry.company,
      role: entry.role,
      priority: entry.priority,
      fit: entry.fit,
      odds: entry.odds,
      status,
      date: entry.date,
      sent,
      age: Math.round((today - new Date(sent)) / 86400000),
      location: entry.location,
      firstContact: outcome ? outcome.firstContact : null,
      contact: outcome ? 1 : 0,
      stagesPassed: outcome ? outcome.stagesPassed : 0,
      furthestStage: outcome ? outcome.furthestStage : null,
      outcomeKind: outcome ? outcome.outcome : null,
      inbound: source.inbound,
      inboundDate: source.date,
    });
  }

  // An outcome row that matches no application means the tracker and the
  // outcomes file have drifted apart. Report it rather than dropping it: a
  // silently unmatched contact deflates every rate in the output.
  const matchedKeys = new Set(cohort.filter(c => c.contact).map(c => `${c.company}|${c.date}`));
  const orphans = outcomes.rows.filter(r => !matchedKeys.has(`${r.company}|${r.date}`));

  // The report column is documentation, not a key. When it disagrees with the
  // row it landed on, say so — that is the duplicate-report-number bug showing
  // itself, and it is worth seeing rather than routing around.
  const reportMismatches = [];
  for (const c of cohort.filter(x => x.contact)) {
    const o = outcomes.byCompanyDate.get(`${c.company}|${c.date}`);
    if (o && o.report !== null && c.num !== null && o.report !== c.num) {
      reportMismatches.push({ company: c.company, date: c.date, outcomes: o.report, tracker: c.num });
    }
  }

  return { cohort, orphans, reportMismatches, outcomes };
}

export function analyse(cohort) {
  const contacts = cohort.filter(c => c.contact);
  const result = {
    n: cohort.length,
    contacts: contacts.length,
    baseRate: cohort.length ? contacts.length / cohort.length : 0,
    scores: {},
    gates: {},
    stages: {},
  };

  for (const key of SCORES) {
    result.scores[key] = {
      r: pearson(cohort.map(c => c[key]), cohort.map(c => c.contact)),
      bands: BANDS.map(b => ({
        label: b.label,
        ...rate(cohort.filter(c => c[key] >= b.lo && c[key] < b.hi)),
      })),
    };
  }

  // Candidate cut points for the apply gate, so the threshold is a reading of
  // the data rather than a habit.
  for (const cut of [3.0, 3.5, 4.0, 4.5]) {
    result.gates[cut.toFixed(1)] = {
      above: rate(cohort.filter(c => c.priority >= cut)),
      below: rate(cohort.filter(c => c.priority < cut)),
    };
  }

  // How deep the conversations went, which separates "got a screen" from
  // "nearly got hired".
  for (const c of contacts) {
    const key = c.furthestStage || 'unknown';
    result.stages[key] = (result.stages[key] || 0) + 1;
  }
  result.medianStages = median(contacts.map(c => c.stagesPassed));

  return result;
}

/**
 * What the inbound rows did, reported on their own.
 *
 * These are held out of the calibration because the company came first, so no
 * score was ever tested. They still matter: an inbound conversation is a real
 * conversation, and how far they go says something the applied cohort cannot.
 */
export function summariseInbound(rows) {
  const byOutcome = {};
  for (const r of rows) {
    const key = r.outcomeKind || (r.contact ? 'unknown' : 'no_conversation');
    byOutcome[key] = (byOutcome[key] || 0) + 1;
  }
  return {
    n: rows.length,
    conversations: rows.filter(r => r.contact).length,
    medianStages: median(rows.filter(r => r.contact).map(r => r.stagesPassed)),
    byOutcome,
    rows: rows.map(r => ({
      company: r.company,
      date: r.date,
      contactedOn: r.inboundDate,
      status: r.status,
      outcome: r.outcomeKind,
      stagesPassed: r.stagesPassed,
    })),
  };
}

// --- recent replies by region ---

/** The candidate's home country, from config/profile.yml `location.country`. */
export function loadHomeCountry(path = join(CAREER_OPS, PROFILE_PATH)) {
  if (!existsSync(path)) return null;
  try {
    return yaml.load(readFileSync(path, 'utf-8'))?.location?.country || null;
  } catch {
    return null;
  }
}

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Sort a tracker location into one of four groups: 'home', 'remote',
 * 'abroad', or 'unknown' when the cell is empty.
 *
 * The groups follow what a hire would need, not the location tiers. Tiers
 * measure desirability; this asks whether the role sits in the country the
 * candidate can already work in. Home wins over remote, so "Remote, Austria" is home, and an
 * office role elsewhere with a remote option is abroad unless it says remote.
 *
 * A note such as "Austria not listed" names the home country to exclude it,
 * so those phrases are removed before matching.
 */
export function classifyRegion(location, homeCountry) {
  let loc = normalizeLocation(location);
  if (!loc || loc === '-') return 'unknown';

  const home = (homeCountry || '').toLowerCase();
  if (home) {
    const h = escapeRegex(home);
    loc = loc
      .replace(new RegExp(`\\b${h}\\s+(?:is\\s+)?not\\s+(?:listed|included|eligible|covered)\\b`, 'g'), ' ')
      .replace(new RegExp(`\\b(?:excluding|excludes|exclude|not in|outside)\\s+${h}\\b`, 'g'), ' ');
    const homeTokens = [home, ...(CITY_TO_COUNTRY[home] || [])];
    if (homeTokens.some(t => new RegExp(`\\b${escapeRegex(t)}\\b`).test(loc))) return 'home';
  }
  if (/\b(?:remote|work from home|wfh)\b/.test(loc)) return 'remote';
  return 'abroad';
}

// Gate-aligned bands. The baseline rate behind each expected count comes from
// these, so they stay wide enough to hold real counts.
const EXPECT_BANDS = [
  { label: '4.0+',    lo: 4,   hi: 99  },
  { label: '3.5-3.9', lo: 3.5, hi: 4   },
  { label: '<3.5',    lo: -1,  hi: 3.5 },
];
const expectBand = p => EXPECT_BANDS.find(b => (p ?? 0) >= b.lo && (p ?? 0) < b.hi);

/**
 * Probability of seeing `k` or fewer successes, where each trial has its own
 * probability. Exact, by dynamic programming over the trials.
 */
export function chanceOfAtMost(k, probs) {
  let dist = [1];
  for (const p of probs) {
    const next = new Array(dist.length + 1).fill(0);
    dist.forEach((v, i) => { next[i] += v * (1 - p); next[i + 1] += v * p; });
    dist = next;
  }
  return dist.slice(0, k + 1).reduce((a, b) => a + b, 0);
}

/**
 * Compare recent applications against what older ones predict, per region.
 *
 * Each recent application gets an expected chance of a reply: the older reply
 * rate for its priority band, times the share of past replies that had arrived
 * by its current age. The second factor keeps a batch sent last week from
 * reading as a failure only because its replies haven't arrived yet.
 *
 * `chance` is the probability of a count this low or lower if recent
 * applications behaved like older ones. It is only computed when the count
 * falls below what was expected.
 */
export function recentByRegion(cohort, { windowDays = 60, homeCountry = null } = {}) {
  const rows = cohort.map(c => ({ ...c, region: classifyRegion(c.location, homeCountry) }));
  const earlier = rows.filter(c => c.age >= windowDays);
  const recent = rows.filter(c => c.age < windowDays);

  // Days from sending to the first human contact, from every contact that
  // recorded one. Negative gaps are data-entry noise and are dropped.
  const lags = rows
    .filter(c => c.contact && c.firstContact)
    .map(c => Math.round((new Date(c.firstContact) - new Date(c.sent)) / 86400000))
    .filter(d => Number.isFinite(d) && d >= 0)
    .sort((a, b) => a - b);
  const arrivedBy = age => (lags.length ? lags.filter(d => d <= age).length / lags.length : 1);

  const bandRate = new Map(EXPECT_BANDS.map(b => {
    const inBand = earlier.filter(c => expectBand(c.priority) === b);
    return [b.label, inBand.length ? inBand.filter(c => c.contact).length / inBand.length : 0];
  }));
  const expectFor = c => bandRate.get(expectBand(c.priority).label) * arrivedBy(c.age);

  const summarise = (region, older, newer) => {
    const k = newer.filter(c => c.contact).length;
    const probs = newer.map(expectFor);
    const expected = probs.reduce((a, b) => a + b, 0);
    return {
      region,
      earlier: rate(older),
      recent: { n: newer.length, k },
      expected,
      chance: k < expected ? chanceOfAtMost(k, probs) : null,
    };
  };

  const regions = ['home', 'remote', 'abroad', 'unknown']
    .map(r => summarise(r, earlier.filter(c => c.region === r), recent.filter(c => c.region === r)))
    .filter(r => r.earlier.n || r.recent.n);

  return {
    windowDays,
    homeCountry,
    medianLag: median(lags),
    lagSamples: lags.length,
    bandRates: Object.fromEntries(bandRate),
    regions,
    total: summarise('total', earlier, recent),
  };
}

function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// --- output ---

const pct = v => (v * 100).toFixed(1) + '%';
const oneIn = (k, n) => (k ? `1 in ${Math.round(n / k)}` : 'none');

function printRecent(recent) {
  const label = r => ({
    home: recent.homeCountry || 'Home country',
    remote: 'Remote',
    abroad: 'Abroad',
    unknown: 'Not stated',
    total: 'All',
  })[r];
  const W = recent.windowDays;
  console.log(`\n  Recent replies by region (last ${W} days against everything older):`);
  console.log(`    Expected = the older reply rate for each priority band, scaled by how long`);
  console.log(`    each recent application has been out. Half of past replies came within`);
  console.log(`    ${recent.medianLag} days (${recent.lagSamples} replies with a recorded date).`);
  console.log(`    ${'region'.padEnd(12)} ${'older'.padEnd(15)} ${`last ${W}d`.padEnd(9)} expected  chance of this few`);

  const line = r => {
    const older = `${r.earlier.k}/${r.earlier.n}`.padEnd(7) + pct(r.earlier.rate).padStart(6);
    const newer = `${r.recent.k}/${r.recent.n}`;
    let chance = '-';
    let flag = '';
    if (r.chance !== null) {
      chance = r.chance < 0.01 ? '<1%' : `${Math.round(r.chance * 100)}%`;
      if (r.expected < 1) flag = '  too few to judge';
      else if (r.chance < 0.05) flag = '  ⚠️  fewer than expected';
    }
    console.log(`    ${label(r.region).padEnd(12)} ${older.padEnd(15)} ${newer.padEnd(9)} ` +
      `${r.expected.toFixed(1).padStart(8)}  ${chance}${flag}`);
  };
  recent.regions.forEach(line);
  line(recent.total);
}

function printReport(result, orphans, reportMismatches, minAge, inbound, withInbound, recent = null) {
  const scope = minAge ? ` (applications at least ${minAge} days old)` : '';
  console.log(`\nScoring calibration${scope}`);
  console.log(`${result.n} applications sent, ${result.contacts} produced a real conversation ` +
    `(${pct(result.baseRate)}, ${oneIn(result.contacts, result.n)})`);
  console.log(withInbound
    ? `  including ${inbound.n} conversation(s) the company started; pass no flag to hold those out\n`
    : `  ${inbound.n} row(s) the company started are held out, listed below\n`);

  for (const key of SCORES) {
    const s = result.scores[key];
    console.log(`  ${key.toUpperCase().padEnd(9)} r = ${s.r.toFixed(3)}`);
    for (const b of s.bands) {
      const bar = '█'.repeat(Math.round(b.rate * 40));
      console.log(`    ${b.label.padEnd(9)} ${String(b.k).padStart(2)}/${String(b.n).padEnd(3)} ` +
        `${pct(b.rate).padStart(6)}  ${bar}`);
    }
    console.log('');
  }

  console.log('  Gate options (priority):');
  for (const [cut, g] of Object.entries(result.gates)) {
    console.log(`    >= ${cut}   above: ${String(g.above.k).padStart(2)}/${String(g.above.n).padEnd(3)} ` +
      `${pct(g.above.rate).padStart(6)}   below: ${String(g.below.k).padStart(2)}/${String(g.below.n).padEnd(3)} ` +
      `${pct(g.below.rate).padStart(6)}`);
  }

  console.log('\n  Furthest stage reached:');
  const order = ['screen', 'hiring_manager', 'technical', 'case_study', 'final', 'offer', 'unknown'];
  for (const stage of order) {
    if (result.stages[stage]) console.log(`    ${stage.padEnd(16)} ${result.stages[stage]}`);
  }
  console.log(`    median stages passed: ${result.medianStages}`);

  if (inbound.n) {
    const held = withInbound ? 'counted above' : 'held out of the rates above';
    console.log(`\n  Started by the company (${held}):`);
    console.log(`    ${inbound.n} row(s), ${inbound.conversations} produced a real conversation, ` +
      `median ${inbound.medianStages} stage(s) passed`);
    const outcomes = Object.entries(inbound.byOutcome).map(([k, v]) => `${k} ${v}`).join(', ');
    if (outcomes) console.log(`    ${outcomes}`);
    for (const r of inbound.rows) {
      const when = r.contactedOn || 'date unknown';
      console.log(`      ${r.company.padEnd(12)} ${String(when).padEnd(13)} ${r.outcome || 'no conversation recorded'}`);
    }
  }

  if (recent) printRecent(recent);

  if (orphans.length) {
    console.log(`\n  ⚠️  ${orphans.length} outcome row(s) match no sent application:`);
    for (const o of orphans) console.log(`     ${o.company} (${o.date})`);
  }
  if (reportMismatches.length) {
    console.log(`\n  ⚠️  ${reportMismatches.length} outcome row(s) name a report number the tracker disagrees with:`);
    for (const m of reportMismatches) {
      console.log(`     ${m.company} (${m.date}): outcomes says ${m.outcomes}, tracker says ${m.tracker}`);
    }
  }
  console.log('');
}

// --- CLI ---

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;

if (isMain) {
  const { cohort, orphans, reportMismatches } = buildCohort();
  const aged = MIN_AGE ? cohort.filter(c => c.age >= MIN_AGE) : cohort;
  const inbound = summariseInbound(aged.filter(c => c.inbound));
  const scoped = withInbound ? aged : aged.filter(c => !c.inbound);
  const result = analyse(scoped);

  // The region section needs young applications, so it ignores --min-age.
  const recentCohort = withInbound ? cohort : cohort.filter(c => !c.inbound);
  const recent = recentByRegion(recentCohort, { windowDays: WINDOW, homeCountry: loadHomeCountry() });

  if (jsonMode) {
    console.log(JSON.stringify(
      { ...result, minAge: MIN_AGE, withInbound, inbound, recent, orphans, reportMismatches }, null, 2));
  } else {
    printReport(result, orphans, reportMismatches, MIN_AGE, inbound, withInbound, recent);
  }
}
