#!/usr/bin/env node

/**
 * scan-core.mjs — Shared logic for the portal scanners.
 *
 * Used by scan.mjs (ATS boards) and scan-linkedin.mjs (LinkedIn guest API).
 *
 * Holds three things:
 *   1. Geography tables + the location tier resolver
 *   2. Dedup that survives URL-format drift (LinkedIn especially)
 *   3. pipeline.md / scan-history.tsv / scan-runs.tsv writers
 *
 * Geography is system knowledge and lives here. WHICH tier a country lands in
 * is a personal preference and lives in config/profile.yml under `location.tiers`.
 */

import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';
import { escapeCell, splitRow } from './markdown-core.mjs';

export const SCAN_HISTORY_PATH = 'data/scan-history.tsv';
// One row per search per run. This is the evidence base for the scan
// experiments in data/scan-experiments.yml, read by analyze-scan.mjs.
export const SCAN_RUNS_PATH = 'data/scan-runs.tsv';
export const PIPELINE_PATH = 'data/pipeline.md';
export const APPLICATIONS_PATH = 'data/applications.md';
export const APPLICATIONS_ARCHIVE_PATH = 'data/applications-archive.md';

// Every file holding tracker rows. Dedup must span both: a role that was
// skipped or rejected months ago lives in the archive, and a scanner that only
// reads the live tracker will queue it again on the next sweep.
export const APPLICATIONS_PATHS = [APPLICATIONS_PATH, APPLICATIONS_ARCHIVE_PATH];
export const PROFILE_PATH = 'config/profile.yml';

// Section new offers get appended to. Kept in English to match pipeline.md.
const PIPELINE_SECTION = '## New (Today)';

// ── Geography ───────────────────────────────────────────────────────

export const EU_MEMBERS = [
  'austria', 'belgium', 'bulgaria', 'croatia', 'cyprus', 'czechia',
  'czech republic', 'denmark', 'estonia', 'finland', 'france', 'germany',
  'deutschland', 'greece', 'hungary', 'ireland', 'italy', 'latvia',
  'lithuania', 'luxembourg', 'malta', 'netherlands', 'poland', 'portugal',
  'romania', 'slovakia', 'slovenia', 'spain', 'sweden',
];

export const EUROPE_NON_EU = [
  'switzerland', 'united kingdom', 'uk', 'great britain', 'england',
  'scotland', 'wales', 'northern ireland', 'norway', 'iceland',
  'liechtenstein', 'serbia', 'ukraine', 'moldova', 'albania',
  'bosnia and herzegovina', 'bosnia', 'north macedonia', 'macedonia',
  'montenegro', 'kosovo', 'belarus', 'turkey', 'turkiye', 'armenia',
];

// Region words that mean "anywhere in Europe" — reachable from Austria, so they
// resolve to the EU tier rather than to any single country's tier.
const EU_REGION_WORDS = [
  'european union', 'europe', 'european', 'eu', 'emea', 'eea', 'cet', 'cest',
  'eu remote', 'europe remote',
];

const GLOBAL_REMOTE_WORDS = [
  'global', 'globally', 'worldwide', 'anywhere', 'work from anywhere',
  'fully distributed', 'distributed', 'any location', 'international',
];

const REMOTE_WORDS = ['remote', 'hybrid', 'work from home', 'wfh'];

// Explicitly outside scope. Listed so "Remote - United States" is recognised as
// out rather than falling into the ambiguous-remote bucket.
export const NON_EUROPEAN = [
  'united states', 'usa', 'us', 'america', 'canada', 'india', 'singapore',
  'japan', 'china', 'australia', 'new zealand', 'brazil', 'mexico',
  'argentina', 'chile', 'colombia', 'peru', 'uruguay', 'costa rica',
  'united arab emirates', 'uae', 'saudi arabia', 'qatar', 'south africa',
  'kenya', 'nigeria', 'egypt', 'south korea', 'korea', 'taiwan',
  'hong kong', 'thailand', 'vietnam', 'philippines', 'indonesia',
  'malaysia', 'pakistan', 'bangladesh', 'latam', 'apac', 'anz', 'amer',
  // cities
  'san francisco', 'bay area', 'new york', 'nyc', 'brooklyn', 'seattle',
  'austin', 'boston', 'chicago', 'denver', 'los angeles', 'san jose',
  'palo alto', 'mountain view', 'sunnyvale', 'santa clara', 'cupertino',
  'redmond', 'atlanta', 'miami', 'dallas', 'houston', 'portland',
  'phoenix', 'washington dc', 'san diego', 'salt lake city', 'raleigh',
  'toronto', 'vancouver', 'montreal', 'ottawa', 'waterloo',
  'bangalore', 'bengaluru', 'hyderabad', 'mumbai', 'pune', 'new delhi',
  'gurgaon', 'gurugram', 'noida', 'chennai', 'kolkata', 'ahmedabad',
  'tokyo', 'osaka', 'kyoto', 'seoul', 'shanghai', 'beijing', 'shenzhen',
  'guangzhou', 'taipei', 'sydney', 'melbourne', 'brisbane', 'perth',
  'auckland', 'wellington', 'sao paulo', 'rio de janeiro', 'belo horizonte',
  'mexico city', 'guadalajara', 'buenos aires', 'bogota', 'santiago',
  'lima', 'montevideo', 'dubai', 'abu dhabi', 'riyadh', 'doha',
  'cape town', 'johannesburg', 'nairobi', 'lagos', 'cairo', 'bangkok',
  'ho chi minh', 'hanoi', 'manila', 'jakarta', 'kuala lumpur',
  'karachi', 'lahore', 'dhaka', 'colombo',
];

// City → country. Diacritics are folded before matching, so the ASCII form
// here also catches "München", "Zürich", "Kraków", "București".
export const CITY_TO_COUNTRY = {
  austria: ['vienna', 'wien', 'linz', 'graz', 'salzburg', 'innsbruck', 'klagenfurt'],
  germany: ['berlin', 'munich', 'munchen', 'hamburg', 'cologne', 'koln',
    'frankfurt', 'stuttgart', 'dusseldorf', 'leipzig', 'dresden', 'nuremberg',
    'nurnberg', 'karlsruhe', 'heidelberg', 'bonn', 'essen', 'bremen',
    'hannover', 'hanover', 'munster', 'mannheim', 'potsdam', 'darmstadt',
    'aachen', 'freiburg', 'jena', 'walldorf', 'ismaning', 'unterfohring'],
  switzerland: ['zurich', 'zug', 'geneva', 'geneve', 'lausanne', 'basel',
    'bern', 'lugano', 'st gallen', 'winterthur', 'lucerne'],
  romania: ['bucharest', 'bucuresti', 'cluj', 'cluj-napoca', 'iasi',
    'timisoara', 'brasov', 'sibiu', 'oradea', 'constanta'],
  'united kingdom': ['london', 'manchester', 'edinburgh', 'cambridge',
    'oxford', 'bristol', 'glasgow', 'leeds', 'birmingham', 'belfast',
    'reading', 'sheffield', 'newcastle', 'brighton', 'nottingham'],
  israel: ['tel aviv', 'herzliya', 'haifa', 'jerusalem', 'raanana',
    "ra'anana", 'petah tikva', 'netanya', 'beer sheva', 'ramat gan',
    'rehovot', 'yokneam'],
  france: ['paris', 'lyon', 'toulouse', 'marseille', 'bordeaux', 'lille',
    'nantes', 'nice', 'grenoble', 'montpellier', 'sophia antipolis',
    'rennes', 'strasbourg'],
  belgium: ['brussels', 'bruxelles', 'brussel', 'antwerp', 'antwerpen',
    'ghent', 'gent', 'leuven', 'liege', 'mechelen'],
  netherlands: ['amsterdam', 'rotterdam', 'utrecht', 'eindhoven',
    'the hague', 'den haag', 'delft', 'groningen', 'hilversum', 'haarlem'],
  spain: ['madrid', 'barcelona', 'valencia', 'seville', 'sevilla', 'malaga',
    'bilbao', 'zaragoza', 'palma', 'alicante'],
  portugal: ['lisbon', 'lisboa', 'porto', 'braga', 'coimbra', 'aveiro'],
  ireland: ['dublin', 'cork', 'galway', 'limerick'],
  poland: ['warsaw', 'warszawa', 'krakow', 'wroclaw', 'gdansk', 'poznan',
    'katowice', 'lodz', 'szczecin'],
  czechia: ['prague', 'praha', 'brno', 'ostrava', 'plzen'],
  sweden: ['stockholm', 'gothenburg', 'goteborg', 'malmo', 'lund', 'uppsala'],
  denmark: ['copenhagen', 'kobenhavn', 'aarhus', 'odense', 'aalborg'],
  finland: ['helsinki', 'espoo', 'tampere', 'oulu', 'turku'],
  italy: ['milan', 'milano', 'rome', 'roma', 'turin', 'torino', 'bologna',
    'florence', 'firenze', 'naples', 'napoli', 'padua', 'padova'],
  greece: ['athens', 'thessaloniki', 'patras'],
  hungary: ['budapest', 'debrecen', 'szeged'],
  bulgaria: ['sofia', 'plovdiv', 'varna', 'burgas'],
  croatia: ['zagreb', 'split', 'rijeka', 'osijek'],
  slovakia: ['bratislava', 'kosice'],
  slovenia: ['ljubljana', 'maribor'],
  estonia: ['tallinn', 'tartu'],
  latvia: ['riga'],
  lithuania: ['vilnius', 'kaunas'],
  luxembourg: ['luxembourg city'],
  malta: ['valletta', 'sliema'],
  cyprus: ['nicosia', 'limassol'],
  norway: ['oslo', 'bergen', 'trondheim', 'stavanger'],
  iceland: ['reykjavik'],
  serbia: ['belgrade', 'beograd', 'novi sad'],
  ukraine: ['kyiv', 'kiev', 'lviv', 'kharkiv', 'odesa', 'odessa', 'dnipro'],
  turkey: ['istanbul', 'ankara', 'izmir'],
  armenia: ['yerevan'],
  moldova: ['chisinau'],
  albania: ['tirana'],
  bosnia: ['sarajevo', 'banja luka'],
  'north macedonia': ['skopje'],
  montenegro: ['podgorica'],
  belarus: ['minsk'],
};

// ── Normalization + matching ────────────────────────────────────────

/**
 * Fold to a form the keyword lists can match: lowercase, diacritics stripped,
 * periods removed ("U.S.A." → "usa"), separators collapsed to spaces.
 */
export function normalizeLocation(raw) {
  return (raw || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[|/,;()\[\]—–-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Word-boundary match. Substring matching is unsafe here — "us" appears inside
 * "austria", "eu" inside "deutschland".
 */
function hasToken(haystack, token) {
  return new RegExp(`\\b${escapeRegex(token)}\\b`).test(haystack);
}

function hasAny(haystack, tokens) {
  return tokens.some(t => hasToken(haystack, t));
}

// ── Tier resolver ───────────────────────────────────────────────────

const DEFAULT_TIERS = {
  S: { score: 5.0, countries: ['austria', 'germany'], eu: true, global_remote: true },
  A: { score: 4.0, countries: ['switzerland', 'romania', 'united kingdom'] },
  B: { score: 3.0, countries: ['israel'], other_europe: true },
  C: { score: 2.0, countries: ['france', 'belgium'] },
};

const TIER_ORDER = ['S', 'A', 'B', 'C'];

/**
 * Build a resolver from the tier config in config/profile.yml.
 *
 * Precedence, highest wins:
 *   1. Explicitly named country (France beats the EU catch-all)
 *   2. EU membership       → the tier flagged `eu: true`
 *   3. Other European      → the tier flagged `other_europe: true`
 *   4. Global remote       → the tier flagged `global_remote: true`
 *   5. Nothing matched     → untiered
 *
 * A multi-location posting is judged by its BEST tier: "Paris | Berlin"
 * is a Berlin opportunity that also happens to offer Paris.
 */
export function buildTierResolver(tierConfig) {
  const tiers = tierConfig && Object.keys(tierConfig).length ? tierConfig : DEFAULT_TIERS;

  // country → tier, from the explicit country lists
  const countryTier = new Map();
  for (const name of TIER_ORDER) {
    for (const country of tiers[name]?.countries || []) {
      countryTier.set(country.toLowerCase(), name);
    }
  }

  const tierWithFlag = (flag) => TIER_ORDER.find(n => tiers[n]?.[flag]) || null;
  const euTier = tierWithFlag('eu');
  const otherEuropeTier = tierWithFlag('other_europe');
  const globalTier = tierWithFlag('global_remote');

  const scoreOf = (name) => tiers[name]?.score ?? null;
  const rank = (name) => (name ? TIER_ORDER.indexOf(name) : Infinity);

  return function resolveTier(rawLocation) {
    const loc = normalizeLocation(rawLocation);

    if (!loc) {
      return { tier: null, score: null, country: null, reason: 'no-location', keep: true };
    }

    // 1. Which countries does this string name, directly or via a city?
    const matched = new Set();
    for (const country of [...EU_MEMBERS, ...EUROPE_NON_EU, 'israel']) {
      if (hasToken(loc, country)) matched.add(country);
    }
    for (const [country, cities] of Object.entries(CITY_TO_COUNTRY)) {
      if (hasAny(loc, cities)) matched.add(country);
    }

    // Normalize UK aliases onto the canonical name used in the tier config
    const UK_ALIASES = ['uk', 'great britain', 'england', 'scotland', 'wales', 'northern ireland'];
    if (UK_ALIASES.some(a => matched.has(a))) {
      UK_ALIASES.forEach(a => matched.delete(a));
      matched.add('united kingdom');
    }
    if (matched.has('czech republic')) { matched.delete('czech republic'); matched.add('czechia'); }
    if (matched.has('deutschland')) { matched.delete('deutschland'); matched.add('germany'); }

    let best = null;
    let bestCountry = null;
    for (const country of matched) {
      const t = countryTier.get(country)
        ?? (EU_MEMBERS.includes(country) ? euTier : otherEuropeTier);
      if (!t) continue;
      if (rank(t) < rank(best)) { best = t; bestCountry = country; }
    }
    if (best) {
      return { tier: best, score: scoreOf(best), country: bestCountry, reason: 'country', keep: true };
    }

    // 2. No country named. Region-wide Europe/EU remote is reachable from home.
    const isRemote = hasAny(loc, REMOTE_WORDS);
    if (hasAny(loc, EU_REGION_WORDS) && euTier) {
      return { tier: euTier, score: scoreOf(euTier), country: null, reason: 'eu-region', keep: true };
    }

    // 3. Global remote.
    if (hasAny(loc, GLOBAL_REMOTE_WORDS) && globalTier) {
      const outside = hasAny(loc, NON_EUROPEAN);
      if (!outside) {
        return { tier: globalTier, score: scoreOf(globalTier), country: null, reason: 'global-remote', keep: true };
      }
    }

    // 4. Explicitly somewhere else.
    if (hasAny(loc, NON_EUROPEAN)) {
      return { tier: null, score: null, country: null, reason: 'outside-scope', keep: false };
    }

    // 5. Bare "Remote" with no region at all — ambiguous, worth a human look.
    if (isRemote) {
      return { tier: null, score: null, country: null, reason: 'unqualified-remote', keep: true };
    }

    return { tier: null, score: null, country: null, reason: 'unrecognized', keep: false };
  };
}

/** Read `location.tiers` out of config/profile.yml. Falls back to defaults. */
export function loadTierConfig(path = PROFILE_PATH) {
  if (!existsSync(path)) return null;
  try {
    const profile = yaml.load(readFileSync(path, 'utf-8'));
    return profile?.location?.tiers || null;
  } catch {
    return null;
  }
}

// ── Title filter ────────────────────────────────────────────────────

/**
 * Three-way title classifier.
 *
 *   'pass'    — a product role naming one of the target domains
 *   'generic' — a product role whose title names no domain at all
 *   'reject'  — not a product role, or carrying a disqualifying keyword
 *
 * The distinction matters. A bare "Senior Product Manager" is not a negative
 * signal, it is the ABSENCE of a signal, and treating the two the same silently
 * discards real roles: a coverage audit on 2026-08-03 found nine relevant
 * postings (Bynder, Teya, Secfi, Quinyx, Finom, Iterable, Bloomreach, Toptal,
 * Smartex) dropped purely for having uninformative titles. Callers keep
 * 'generic' and let a later, better-informed layer judge it.
 */
export function classifyTitle(titleFilter) {
  const detailed = classifyTitleDetailed(titleFilter);
  return (title) => detailed(title).verdict;
}

const VERDICT_RANK = { reject: 0, generic: 1, pass: 2 };

/**
 * Keyword matcher for title filters.
 *
 * Keywords of four or more characters match as substrings. Shorter ones
 * ("AI", "API", "PM", "IDP") match as whole words, because as substrings they
 * fire inside ordinary words: "AI" sits in Retail, Principal, Daily and
 * Detail, and "PM" sits in Development. Measured 2026-11-03: 138 of 3,167
 * distinct LinkedIn titles in the scan history passed the gate on that alone.
 *
 * An upper-case token glued to a lower-case word still counts ("CodeAI",
 * "GitHubAPI"), since camel case is how product names write an acronym.
 */
export function buildKeywordMatcher(keywords) {
  const esc = (k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tests = (keywords || []).map((k) => {
    const lower = k.toLowerCase();
    if (lower.length > 3) return (title, lowerTitle) => lowerTitle.includes(lower);
    const word = new RegExp(`(?<![a-z0-9])${esc(lower)}(?![a-z0-9])`, 'i');
    const camel = k === k.toUpperCase() ? new RegExp(`(?<=[a-z])${esc(k)}(?![A-Za-z])`) : null;
    return (title) => word.test(title) || (camel !== null && camel.test(title));
  });
  return (title) => {
    const lowerTitle = (title || '').toLowerCase();
    return tests.some((t) => t(title || '', lowerTitle));
  };
}

/**
 * Same three outcomes as classifyTitle, plus the id of the experiment that
 * changed the outcome, if one did.
 *
 * `trials` extends the base filter without editing it: each trial adds
 * `role_gate`, `positive` or `negative` keywords and carries an `exp` id from
 * data/scan-experiments.yml. A trial can only improve a verdict (reject to
 * generic, generic to pass), so the base list stays the control and the scan
 * log can say which roles only the trial admitted.
 */
export function classifyTitleDetailed(titleFilter, trials = []) {
  const build = (extra = {}) => {
    const gate = buildKeywordMatcher([...(titleFilter?.role_gate || []), ...(extra.role_gate || [])]);
    const hasGate = (titleFilter?.role_gate || []).length + (extra.role_gate || []).length > 0;
    const negative = buildKeywordMatcher([...(titleFilter?.negative || []), ...(extra.negative || [])]);
    const positiveList = [...(titleFilter?.positive || []), ...(extra.positive || [])];
    const positive = buildKeywordMatcher(positiveList);
    return (title) => {
      // role_gate: the title must look like a product role at all. Without this,
      // broad topic keywords ("AI", "Agent") pull in engineers, advocates and marketers.
      if (hasGate && !gate(title)) return 'reject';
      if (negative(title)) return 'reject';
      if (positiveList.length === 0 || positive(title)) return 'pass';
      return 'generic';
    };
  };

  const base = build();
  // Trials never relax `negative`, so only their gate and lane words count.
  const trialClassifiers = trials
    .filter((t) => t?.exp)
    .map((t) => ({ exp: t.exp, classify: build({ role_gate: t.role_gate, positive: t.positive }) }));

  return (title) => {
    const verdict = base(title);
    if (verdict === 'pass') return { verdict, exp: null };
    for (const { exp, classify } of trialClassifiers) {
      const v = classify(title);
      if (VERDICT_RANK[v] > VERDICT_RANK[verdict]) return { verdict: v, exp };
    }
    return { verdict, exp: null };
  };
}

/** Boolean form, kept for callers that only want pass/fail (scan.mjs). */
export function buildTitleFilter(titleFilter) {
  const classify = classifyTitle(titleFilter);
  return (title) => classify(title) === 'pass';
}

// ── URL canonicalization ────────────────────────────────────────────

/**
 * LinkedIn serves the same posting under many URLs: country subdomains
 * (de./www./uk.), slugged paths, and tracking query strings. Dedup has to key
 * on the numeric job ID or the same role reappears every scan.
 */
export function linkedinJobId(url) {
  if (!url || !/linkedin\.com/i.test(url)) return null;
  const m =
    url.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})/i) ||
    url.match(/currentJobId=(\d{6,})/i) ||
    url.match(/urn:li:jobPosting:(\d{6,})/i);
  return m ? m[1] : null;
}

export function canonicalLinkedInUrl(jobId) {
  return `https://www.linkedin.com/jobs/view/${jobId}`;
}

/** Every key a URL should be remembered under. */
export function dedupKeys(url) {
  const keys = [url];
  const id = linkedinJobId(url);
  if (id) keys.push(`li:${id}`);
  return keys;
}

// ── Dedup ───────────────────────────────────────────────────────────

/**
 * One scan-history.tsv line as named fields.
 *
 * Columns: url, first_seen, portal, title, company, status, query, exp,
 * search_loc. The last three are written by the scanners from 2026-11-03 and are
 * blank on every older row, so a reader must tolerate six to nine fields. Five rows from
 * April 2026 carry a leading date instead (date, url, status, company, title);
 * they are read in their own order.
 */
export function parseHistoryLine(line) {
  const f = line.split('\t');
  if (/^\d{4}-\d{2}-\d{2}$/.test(f[0]) && /^https?:/.test(f[1] || '')) {
    return { url: f[1], firstSeen: f[0], portal: '', status: f[2] || '', company: f[3] || '', title: f[4] || '', query: '', exp: '', searchLoc: '' };
  }
  if (!f[0]) return null;
  return {
    url: f[0], firstSeen: f[1] || '', portal: f[2] || '', title: f[3] || '',
    company: f[4] || '', status: f[5] || '', query: f[6] || '', exp: f[7] || '',
    searchLoc: f[8] || '',
  };
}

/** Every parsed row of the scan history, header skipped. */
export function readScanHistory() {
  if (!existsSync(SCAN_HISTORY_PATH)) return [];
  return readFileSync(SCAN_HISTORY_PATH, 'utf-8').split('\n').slice(1)
    .map(parseHistoryLine).filter(Boolean);
}

export function loadSeenUrls() {
  const seen = new Set();
  const add = (url) => dedupKeys(url).forEach(k => seen.add(k));

  for (const row of readScanHistory()) add(row.url);

  // Match ANY url in pipeline.md, not just "- [ ]" lines. Entries arrive as bare
  // URLs too (pasted by hand, or written by an older scanner), and missing them
  // means re-adding roles that are already queued.
  for (const path of [PIPELINE_PATH, ...APPLICATIONS_PATHS]) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf-8');
    for (const match of text.matchAll(/https?:\/\/[^\s|)\]]+/g)) {
      add(match[0].replace(/[.,]+$/, ''));
    }
  }

  return seen;
}

export function loadSeenCompanyRoles() {
  const seen = new Set();

  for (const path of APPLICATIONS_PATHS) {
    if (!existsSync(path)) continue;
    const text = readFileSync(path, 'utf-8');
    for (const match of text.matchAll(/\|[^|]+\|[^|]+\|\s*([^|]+)\s*\|\s*([^|]+)\s*\|/g)) {
      const company = match[1].trim().toLowerCase();
      const role = match[2].trim().toLowerCase();
      if (company && role && company !== 'company') seen.add(`${company}::${role}`);
    }
  }

  // Also index the pending inbox. One opening is commonly reachable through two
  // sources — its Greenhouse URL and its LinkedIn URL — so URL dedup alone lets
  // the second scanner re-add a role the first already queued.
  if (existsSync(PIPELINE_PATH)) {
    for (const line of readFileSync(PIPELINE_PATH, 'utf-8').split('\n')) {
      if (!line.trim().startsWith('- [')) continue;
      const entry = parsePipelineLine(line.trim());
      if (!entry) continue;
      const company = entry.company.toLowerCase();
      const role = entry.title.toLowerCase();
      if (company && role) seen.add(`${company}::${role}`);
    }
  }

  // And the scan history, which is the only record that survives a role leaving
  // the inbox. Without it, anything cleared by `triage.mjs --drain` loses its
  // company+role key and comes straight back the moment the board re-serves the
  // same opening under a new posting id — which N26 does for every city it
  // lists a req in.
  for (const { title, company } of readScanHistory()) {
    if (!company || !title) continue;
    seen.add(`${company.trim().toLowerCase()}::${title.trim().toLowerCase()}`);
  }

  return seen;
}

export function isSeen(seen, url, company, title, seenRoles) {
  if (dedupKeys(url).some(k => seen.has(k))) return true;
  return seenRoles.has(`${company.toLowerCase()}::${title.toLowerCase()}`);
}

export function markSeen(seen, seenRoles, url, company, title) {
  dedupKeys(url).forEach(k => seen.add(k));
  seenRoles.add(`${company.toLowerCase()}::${title.toLowerCase()}`);
}

// ── Pipeline line format ────────────────────────────────────────────
//
// A pipeline line is `- [ ] url | company | title | location | markers…`, so
// the pipe is the field separator. Escaping and splitting live in
// markdown-core.mjs, shared with the tracker files that use the same
// convention. Only the line's own shape is decided here.

const PIPELINE_MARKER = /^(tier [SABC]|posted \d{4}-\d{2}-\d{2}|title-generic|desc-lane)$/;

/**
 * Parse one `- [ ]` pipeline line into its fields.
 *
 * Trailing markers (tier / posted / title-generic / desc-lane) have fixed shapes, so they
 * are pulled off first from any position. What remains is url, company, title
 * and an optional location. Extra fields there mean an unescaped legacy line:
 * fold them into the title rather than into the location, because a split
 * title is the common case and the domain half is the part worth keeping.
 */
export function parsePipelineLine(line) {
  const parts = splitRow(line);
  const url = (parts[0].match(/https?:\/\/\S+/) || [])[0];
  if (!url || parts.length < 3) return null;

  const markers = [];
  for (let i = parts.length - 1; i >= 3; i--) {
    if (PIPELINE_MARKER.test(parts[i])) markers.unshift(...parts.splice(i, 1));
  }

  const tier = (markers.find(m => m.startsWith('tier ')) || '').replace('tier ', '') || null;
  const posted = (markers.find(m => m.startsWith('posted ')) || '').replace('posted ', '') || '';
  const titleGeneric = markers.includes('title-generic');
  const descLane = markers.includes('desc-lane');

  // parts is now [url, company, title…, location?]. A bare three-field line
  // carries no location, so never let the title be read as one.
  const location = parts.length > 3 ? parts.pop() : '';
  const title = parts.slice(2).join(' | ');

  return { url, company: parts[1], title, location, tier, posted, titleGeneric, descLane };
}

// ── Writers ─────────────────────────────────────────────────────────

function formatOfferLine(o) {
  const parts = [o.url, escapeCell(o.company), escapeCell(o.title)];
  if (o.location) parts.push(escapeCell(o.location));
  if (o.tier) parts.push(`tier ${o.tier}`);
  if (o.posted) parts.push(`posted ${o.posted}`);
  // Marks a title that named no target domain. triage.mjs buckets these apart
  // so they never dilute the worth-evaluating list.
  if (o.titleGeneric) parts.push('title-generic');
  // The title named no lane but the job description did (see linkedin.generic
  // `describe` mode). Triage ranks these above a bare generic title.
  if (o.descLane) parts.push('desc-lane');
  return `- [ ] ${parts.join(' | ')}`;
}

export function appendToPipeline(offers) {
  if (offers.length === 0) return;

  let text = existsSync(PIPELINE_PATH)
    ? readFileSync(PIPELINE_PATH, 'utf-8')
    : '# Pipeline — Pending Evaluation\n';

  const block = offers.map(formatOfferLine).join('\n');
  const idx = text.indexOf(PIPELINE_SECTION);

  if (idx === -1) {
    // Create the section directly under the H1 so new offers stay at the top.
    const firstBreak = text.indexOf('\n\n');
    const insertAt = firstBreak === -1 ? text.length : firstBreak + 2;
    text = `${text.slice(0, insertAt)}${PIPELINE_SECTION}\n\n${block}\n\n${text.slice(insertAt)}`;
  } else {
    const afterMarker = idx + PIPELINE_SECTION.length;
    const nextSection = text.indexOf('\n## ', afterMarker);
    const insertAt = nextSection === -1 ? text.length : nextSection;
    text = `${text.slice(0, insertAt).replace(/\s+$/, '')}\n${block}\n${text.slice(insertAt)}`;
  }

  writeFileSync(PIPELINE_PATH, text, 'utf-8');
}

const HISTORY_HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tquery\texp\tsearch_loc\n';
const tsvCell = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();

/**
 * Append roles to the scan history. `status` defaults to `added`; the LinkedIn
 * scanner also writes `skipped_desc` for a generic title whose description named
 * no lane, so the next run does not fetch the same description again. `query`
 * and `exp` record which search found the role and which experiment it belongs
 * to, and `searchLoc` the location that search used (the role's own location is
 * in the pipeline line), so analyze-scan.mjs can join them to what happened downstream.
 */
export function appendToScanHistory(offers, date) {
  if (offers.length === 0) return;
  if (!existsSync(SCAN_HISTORY_PATH)) {
    writeFileSync(SCAN_HISTORY_PATH, HISTORY_HEADER, 'utf-8');
  }
  const lines = offers
    .map(o => [o.url, date, o.source, tsvCell(o.title), tsvCell(o.company), o.status || 'added', tsvCell(o.query), tsvCell(o.exp), tsvCell(o.searchLoc)].join('\t'))
    .join('\n') + '\n';
  appendFileSync(SCAN_HISTORY_PATH, lines, 'utf-8');
}

// ── Run log ─────────────────────────────────────────────────────────

export const SCAN_RUN_COLUMNS = [
  'run_id', 'date', 'script', 'mode', 'exp', 'query', 'location', 'remote',
  'pages_read', 'pages_cap', 'last_page_full', 'cards', 'rejected', 'generic',
  'generic_dropped', 'desc_checked', 'desc_pass', 'out_of_tier', 'kept',
  'kept_sole', 'dup_history', 'dup_run', 'new', 'new_by_page', 'gate_trial',
  'run_end',
];

/**
 * Append one row per search to data/scan-runs.tsv. `rows` are objects keyed by
 * SCAN_RUN_COLUMNS. A missing key is written as blank.
 */
export function appendToScanRuns(rows) {
  if (rows.length === 0) return;
  if (!existsSync(SCAN_RUNS_PATH)) {
    writeFileSync(SCAN_RUNS_PATH, SCAN_RUN_COLUMNS.join('\t') + '\n', 'utf-8');
  }
  const lines = rows.map(r => SCAN_RUN_COLUMNS.map(c => tsvCell(r[c])).join('\t')).join('\n') + '\n';
  appendFileSync(SCAN_RUNS_PATH, lines, 'utf-8');
}

/** Parse data/scan-runs.tsv into objects. Numeric columns stay strings. */
export function readScanRuns() {
  if (!existsSync(SCAN_RUNS_PATH)) return [];
  const [header, ...lines] = readFileSync(SCAN_RUNS_PATH, 'utf-8').split('\n').filter(Boolean);
  const cols = header.split('\t');
  return lines.map(l => Object.fromEntries(l.split('\t').map((v, i) => [cols[i], v])));
}

// ── After a scan ────────────────────────────────────────────────────

/**
 * Both scanners call this at the end of every real run. It logs the round's
 * stats, prints where each scan experiment stands, and lists the actions that
 * still need a person or agent. Running it here, not leaving it to whoever
 * starts the scan, is what keeps the evidence loop from depending on memory.
 * A failure is reported and never fails the scan itself.
 */
export function runPostScanReport() {
  const script = fileURLToPath(new URL('./analyze-scan.mjs', import.meta.url));
  const res = spawnSync(process.execPath, [script, '--auto'], { stdio: 'inherit' });
  if (res.status !== 0) console.error('\n⚠ analyze-scan.mjs --auto failed. The scan itself is saved. Run `node analyze-scan.mjs` to see why.');
}

// ── Fetch helpers ───────────────────────────────────────────────────

export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Returns the response body as text. The timeout covers the body read too:
// clearing it once headers arrived let a stalled body hang a LinkedIn run for
// 30+ minutes (2026-12-04).
export async function fetchTextWithTimeout(url, { timeoutMs = 10_000, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
