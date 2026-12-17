#!/usr/bin/env node

/**
 * scan-linkedin.mjs — Zero-token LinkedIn scanner
 *
 * LinkedIn has no public jobs API, but it serves its job search to logged-out
 * visitors through two endpoints that return plain HTML fragments:
 *
 *   /jobs-guest/jobs/api/seeMoreJobPostings/search   → paginated result cards
 *   /jobs-guest/jobs/api/jobPosting/{jobId}          → the full description
 *
 * No account, no browser, no LLM tokens — same cost profile as scan.mjs.
 * Because nothing is authenticated, a bad run costs at worst a rate-limit,
 * never the account.
 *
 * Requests are sequential and paced. This is a DELTA scan: narrow the window
 * with --days rather than crawling deep pagination.
 *
 * Usage:
 *   node scan-linkedin.mjs                     # scan the configured matrix
 *   node scan-linkedin.mjs --dry-run           # preview without writing
 *   node scan-linkedin.mjs --days 30           # widen the window (backfill)
 *   node scan-linkedin.mjs --days 0            # no date window at all
 *   node scan-linkedin.mjs --sweep --days 0 --pages 15 --max-requests 2500
 *                                              # coverage sweep: adds linkedin.sweep
 *                                              # queries and locations to the matrix
 *   node scan-linkedin.mjs --pages 5           # deeper pagination
 *   node scan-linkedin.mjs --remote-only       # skip the plain location searches
 *   node scan-linkedin.mjs --query platform    # only matching queries
 *   node scan-linkedin.mjs --location Austria  # only matching locations
 *   node scan-linkedin.mjs --no-trials         # skip the experiment searches
 *   node scan-linkedin.mjs --trials-only       # run only the experiment searches
 *   node scan-linkedin.mjs --exp E5            # run only one experiment's searches
 *
 * Every real run appends one row per search to data/scan-runs.tsv and tags each
 * new role with the query and experiment that found it. `node analyze-scan.mjs`
 * reads that evidence against the open experiments in data/scan-experiments.yml.
 */

import { readFileSync, existsSync, mkdirSync } from 'fs';
import yaml from 'js-yaml';
import {
  classifyTitleDetailed,
  buildKeywordMatcher,
  buildTierResolver,
  loadTierConfig,
  loadSeenUrls,
  loadSeenCompanyRoles,
  isSeen,
  markSeen,
  appendToPipeline,
  appendToScanHistory,
  appendToScanRuns,
  runPostScanReport,
  canonicalLinkedInUrl,
  fetchTextWithTimeout,
  sleep,
  USER_AGENT,
  PIPELINE_PATH,
  SCAN_HISTORY_PATH,
} from './scan-core.mjs';

const PORTALS_PATH = 'portals.yml';
const SEARCH_ENDPOINT =
  'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';
// The guest endpoint returns 10 cards per request and `start` is a true item
// offset, not a page index. Verified 2026-08-03: start=20 and start=25 overlap
// by five items. Using any other stride silently skips results.
const RESULTS_PER_PAGE = 10;
const DESCRIPTION_ENDPOINT = 'https://www.linkedin.com/jobs-guest/jobs/api/jobPosting';
const APPLICATIONS_PATHS = ['data/applications.md', 'data/applications-archive.md'];

mkdirSync('data', { recursive: true });

/**
 * Companies already in the tracker, lowercased.
 *
 * Used for one decision only: whether a title that names no archetype is still
 * worth queueing. Prior engagement is the evidence the title itself lacks.
 */
function loadEngagedCompanies() {
  const set = new Set();
  // Both tracker files: a company is engaged whether that history is still live
  // or already archived.
  for (const path of APPLICATIONS_PATHS) {
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf-8').split('\n')) {
      if (!line.startsWith('|')) continue;
      // Row shape is `| date | company | role | …`, so index 0 is the empty
      // string before the leading pipe and the company sits at 2.
      const company = (line.split('|')[2] || '').trim().toLowerCase();
      if (company && company !== 'company' && !/^-+$/.test(company)) set.add(company);
    }
  }
  return set;
}

// ── HTML helpers ────────────────────────────────────────────────────

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'",
};

function decodeEntities(s) {
  return (s || '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (full, code) => {
      const key = code.toLowerCase();
      if (ENTITIES[key]) return ENTITIES[key];
      if (key.startsWith('#x')) return String.fromCodePoint(parseInt(key.slice(2), 16));
      if (key.startsWith('#')) return String.fromCodePoint(parseInt(key.slice(1), 10));
      return full;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function firstMatch(html, ...patterns) {
  for (const re of patterns) {
    const m = html.match(re);
    if (m) return decodeEntities(m[1]);
  }
  return '';
}

// ── Card parsing ────────────────────────────────────────────────────

/**
 * The search endpoint returns a bare <li> list, one job card each. Fields are
 * stable but class names carry variant suffixes, so match loosely.
 */
function parseCards(html) {
  const cards = [];
  for (const chunk of html.split(/<li[\s>]/).slice(1)) {
    const jobId = (chunk.match(/urn:li:jobPosting:(\d+)/) || [])[1];
    if (!jobId) continue;

    const title = firstMatch(chunk,
      /base-search-card__title"[^>]*>\s*([\s\S]*?)\s*<\/h3>/,
      /sr-only"[^>]*>\s*([\s\S]*?)\s*<\/span>/);

    const company = firstMatch(chunk,
      /hidden-nested-link"[^>]*>\s*([\s\S]*?)\s*<\/a>/,
      /base-search-card__subtitle"[^>]*>\s*(?:<a[^>]*>)?\s*([\s\S]*?)\s*(?:<\/a>)?\s*<\/h4>/);

    const location = firstMatch(chunk,
      /job-search-card__location"[^>]*>\s*([\s\S]*?)\s*<\/span>/);

    const posted = (chunk.match(/datetime="(\d{4}-\d{2}-\d{2})"/) || [])[1] || '';

    if (!title || !company) continue;
    cards.push({ jobId, title, company, location, posted });
  }
  return cards;
}

// ── Fetching ────────────────────────────────────────────────────────

// LinkedIn throttles on a short rolling window per IP, not with a hard block:
// a 429 clears again within roughly a minute. So back off and continue rather
// than abandoning the run — but never retry immediately, which is what turns a
// soft throttle into a longer one.
const BACKOFF_MS = [45_000, 90_000, 180_000];

async function fetchTextWithBackoff(url, onBackoff) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchTextWithTimeout(url, {
        timeoutMs: 15_000,
        headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html,*/*' },
      });
    } catch (err) {
      if (err.status !== 429 || attempt >= BACKOFF_MS.length) throw err;
      const wait = BACKOFF_MS[attempt];
      onBackoff(attempt + 1, wait);
      await sleep(wait);
    }
  }
}

function fetchSearchPage({ keywords, location, days, start, remote }, onBackoff) {
  const params = new URLSearchParams({ keywords, location, start: String(start) });
  // Omitting f_TPR searches everything LinkedIn still lists. Verified
  // 2026-11-02: results keep coming past start=950 without it.
  if (days > 0) params.set('f_TPR', `r${Math.round(days * 86400)}`);
  // f_WT=2 is LinkedIn's "Remote" work-type facet.
  if (remote) params.set('f_WT', '2');
  // Results come back in relevance order. sortBy=DD was tried 2026-11-03 and
  // returned the identical order, so the guest endpoint ignores it.
  return fetchTextWithBackoff(`${SEARCH_ENDPOINT}?${params}`, onBackoff);
}

/** Plain text of a posting's description, or '' when the markup is not found. */
async function fetchDescription(jobId, onBackoff) {
  const html = await fetchTextWithBackoff(`${DESCRIPTION_ENDPOINT}/${jobId}`, onBackoff);
  const block = html.match(/show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>/);
  return decodeEntities((block ? block[1] : html).replace(/<[^>]+>/g, ' '));
}

/**
 * Lane terms a description names. A title that names no lane is judged here
 * instead: a posting passes when at least `min_matches` distinct terms appear.
 * Terms of three characters or fewer match as whole words.
 */
function buildDescriptionGate(gate) {
  const terms = gate?.terms || [];
  const matchers = terms.map(t => [t, buildKeywordMatcher([t])]);
  const min = Number(gate?.min_matches ?? 2);
  return (text) => {
    const hits = matchers.filter(([, m]) => m(text)).map(([t]) => t);
    return { pass: hits.length >= min, hits };
  };
}

// ── Search plan ─────────────────────────────────────────────────────

function arg(args, name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
}

const searchKey = (s) => `${s.query.toLowerCase()}|${s.location.toLowerCase()}|${s.remote}`;

/**
 * The list of searches a run makes, in order: the standard matrix first, then
 * the experiment searches (`linkedin.trials`). When the request cap bites, the
 * experiments are what get cut, and `--trials-only` runs them on their own.
 *
 * A trial that repeats a search already in the plan is dropped, so one search is
 * never paid for twice and never counted under two experiments.
 */
function buildSearchPlan({ li, args, defaultPages }) {
  const sweepOn = args.includes('--sweep');
  const sweep = sweepOn ? (li.sweep || {}) : {};
  const queryFilter = arg(args, 'query', null)?.toLowerCase();
  const locationFilter = arg(args, 'location', null)?.toLowerCase();
  const expFilter = arg(args, 'exp', null)?.toUpperCase();
  const keepQuery = (q) => !queryFilter || q.toLowerCase().includes(queryFilter);
  const keepLocation = (l) => !locationFilter || l.toLowerCase().includes(locationFilter);
  const pagesByLocation = li.pacing?.max_pages_by_location || {};
  const pagesFor = (loc, override) => Number(override ?? pagesByLocation[loc] ?? defaultPages);

  const plan = [];
  const seen = new Set();
  const add = (s) => {
    const key = searchKey(s);
    if (seen.has(key)) return;
    seen.add(key);
    plan.push(s);
  };

  const coreQueries = (li.queries || []).filter(keepQuery);
  const sweepQueries = (sweep.queries || []).filter(keepQuery);
  const coreLocations = (li.locations || []).filter(keepLocation);
  const sweepLocations = (sweep.locations || []).filter(keepLocation);
  const remoteLocations = (li.remote_locations || []).filter(keepLocation);
  const modeOf = (q, l) => (sweepQueries.includes(q) || sweepLocations.includes(l)) ? 'sweep' : 'core';

  if (!args.includes('--trials-only') && !expFilter) {
    const queries = [...coreQueries, ...sweepQueries];
    const locations = [...coreLocations, ...sweepLocations];
    if (!args.includes('--remote-only')) {
      for (const query of queries) for (const location of locations) {
        add({ query, location, remote: false, exp: '', mode: modeOf(query, location), pages: pagesFor(location), generic: null });
      }
    }
    for (const query of queries) for (const location of remoteLocations) {
      add({ query, location, remote: true, exp: '', mode: modeOf(query, location), pages: pagesFor(location), generic: null });
    }
  }

  if (!args.includes('--no-trials')) {
    for (const t of li.trials || []) {
      if (expFilter && String(t.exp).toUpperCase() !== expFilter) continue;
      const queries = (t.queries === 'standard' ? li.queries : t.queries || []).filter(keepQuery);
      for (const query of queries) for (const location of (t.locations || []).filter(keepLocation)) {
        add({ query, location, remote: Boolean(t.remote), exp: String(t.exp), mode: 'trial', pages: pagesFor(location, t.pages), generic: t.generic || null });
      }
    }
  }
  return plan;
}

// ── Main ────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');

  if (!existsSync(PORTALS_PATH)) {
    console.error('Error: portals.yml not found. Run onboarding first.');
    process.exit(1);
  }

  const config = yaml.load(readFileSync(PORTALS_PATH, 'utf-8'));
  const li = config.linkedin;

  if (!li || li.enabled === false) {
    console.error('LinkedIn scanning is disabled. Set `linkedin.enabled: true` in portals.yml.');
    process.exit(1);
  }

  const pacing = li.pacing || {};
  const days = Number(arg(args, 'days', pacing.posted_within_days ?? 7));
  const defaultPages = Number(arg(args, 'pages', pacing.max_pages_per_search ?? 3));
  const delayMs = Number(pacing.delay_ms ?? 2500);
  const jitterMs = Number(pacing.jitter_ms ?? 1500);

  // Safety valve: the location matrix can grow faster than the rate budget.
  const maxRequests = Number(arg(args, 'max-requests', pacing.max_requests ?? 220));
  const maxDescribe = Number(pacing.max_describe ?? 40);
  const sweepOn = args.includes('--sweep');

  const plan = buildSearchPlan({ li, args, defaultPages });
  if (plan.length === 0) {
    console.error('Nothing to scan — check `linkedin.queries` / `linkedin.locations` / `linkedin.trials` and any --query/--location/--exp filter.');
    process.exit(1);
  }

  // LinkedIn is an open firehose, not a curated board, so it takes a stricter
  // gate when one is configured. Falls back to the global filter otherwise.
  const titleFilter = li.title_filter || config.title_filter;
  const classify = classifyTitleDetailed(titleFilter, titleFilter?.trials || []);
  const usingOwnFilter = Boolean(li.title_filter);
  const describeGate = buildDescriptionGate(li.description_gate);
  const resolveTier = buildTierResolver(loadTierConfig());

  // A 'generic' title names no archetype, so judging it means reading the JD.
  // Keeping every one of them buried the inbox: 997 of 1774 pending rows on
  // 2026-08-12 were generic, and none had been read. Default is now to drop
  // them, except at a company already in the tracker, where a bare "Product
  // Manager" is still a lead. Set linkedin.keep_generic_titles: true to go
  // back to keeping all of them. A trial can override this per search with
  // `generic: describe` (read the description) or `generic: keep`.
  const keepGeneric = li.keep_generic_titles === true;
  const engagedCompanies = loadEngagedCompanies();

  const seenUrls = loadSeenUrls();
  const seenCompanyRoles = loadSeenCompanyRoles();

  const worstCase = plan.reduce((n, s) => n + s.pages, 0) + (plan.some(s => s.generic === 'describe') ? maxDescribe : 0);
  const byMode = plan.reduce((a, s) => ({ ...a, [s.mode]: (a[s.mode] || 0) + 1 }), {});
  console.log(
    `LinkedIn scan — ${plan.length} searches (${Object.entries(byMode).map(([k, v]) => `${v} ${k}`).join(', ')}), ` +
    `${days > 0 ? `posted within ${days}d` : 'no date window'}`
  );
  console.log(`Worst case ${worstCase} requests, capped at ${maxRequests}. Pacing: ${delayMs}ms + up to ${jitterMs}ms jitter between requests`);
  console.log(`Title gate: ${usingOwnFilter ? 'linkedin.title_filter (strict)' : 'global title_filter'}`);
  if (dryRun) console.log('(dry run — no files will be written)');
  console.log('');

  const date = new Date().toISOString().slice(0, 10);
  const runId = new Date().toISOString().slice(0, 19) + 'Z';
  let totalCards = 0;
  let titleRejected = 0;
  let genericDropped = 0;
  let descChecked = 0;
  let descPassed = 0;
  let descSkipped = 0;
  let outOfTier = 0;
  let dupes = 0;
  let requests = 0;
  let backoffs = 0;
  const newOffers = [];
  const descFailed = [];
  const errors = [];
  const runRows = [];
  // job id -> indexes of the searches that returned it, for overlap measurement
  const idSearches = new Map();
  let runEnd = 'complete';

  const onBackoff = (attempt, wait) => {
    backoffs++;
    console.log(`  ⏸ Rate limited after ${requests} requests — backing off ${wait / 1000}s (retry ${attempt}/${BACKOFF_MS.length})`);
  };
  const stopRateLimited = () => {
    console.log(`\n  ⚠ Still rate limited after ${BACKOFF_MS.length} backoffs. Stopping.`);
    console.log('    Everything collected so far is kept, and dedup means a later re-run picks up where this left off.');
    console.log('    If this repeats, raise pacing.delay_ms or trim the query/location matrix.');
    runEnd = 'rate_limited';
  };

  outer:
  for (const [idx, search] of plan.entries()) {
    const { query, location, remote } = search;
    const stats = {
      pages_read: 0, last_page_full: 0, cards: 0, rejected: 0, generic: 0,
      generic_dropped: 0, desc_checked: 0, desc_pass: 0, out_of_tier: 0, kept: 0,
      dup_history: 0, dup_run: 0, new: 0, gate_trial: 0,
    };
    const newByPage = [];
    const keptIds = [];
    const label = `${query} / ${location}${remote ? ' [remote]' : ''}${search.exp ? ` (${search.exp})` : ''}`;

    for (let page = 0; page < search.pages; page++) {
      if (requests >= maxRequests) {
        console.log(`\n  ⚠ Request cap reached (${maxRequests}). Stopping; everything collected is kept.`);
        runEnd = 'request_cap';
        runRows.push({ search, stats, newByPage, keptIds });
        break outer;
      }
      if (requests > 0) await sleep(delayMs + Math.floor(Math.random() * jitterMs));

      let html;
      try {
        html = await fetchSearchPage({ keywords: query, location, days, start: page * RESULTS_PER_PAGE, remote }, onBackoff);
        requests++;
      } catch (err) {
        // Backoff already retried this. A 429 still standing means the window
        // is not recovering, so stop rather than dig in deeper.
        if (err.status === 429) {
          stopRateLimited();
          runRows.push({ search, stats, newByPage, keptIds });
          break outer;
        }
        errors.push({ query, location: location + (remote ? ' [remote]' : ''), page, error: err.message });
        break;
      }

      const cards = parseCards(html);
      stats.pages_read++;
      stats.last_page_full = cards.length >= RESULTS_PER_PAGE ? 1 : 0;
      stats.cards += cards.length;
      totalCards += cards.length;
      newByPage[page] = 0;

      for (const card of cards) {
        const { verdict, exp: gateExp } = classify(card.title);
        if (verdict === 'reject') { stats.rejected++; titleRejected++; continue; }

        // 'generic' means the title named no domain. Absence of a signal is not
        // a negative signal, but at LinkedIn's volume it is also not something
        // anyone reviews, so it is dropped unless kept on purpose.
        const isGeneric = verdict === 'generic';
        const engaged = engagedCompanies.has(card.company.toLowerCase().trim());
        const genericMode = search.generic || (keepGeneric ? 'keep' : 'drop');
        if (isGeneric) {
          stats.generic++;
          if (genericMode === 'drop' && !engaged) {
            stats.generic_dropped++;
            genericDropped++;
            if (sweepOn) console.log(`  · GENERIC\t${canonicalLinkedInUrl(card.jobId)}\t${card.company}\t${card.title}\t${card.location}\t${card.posted}`);
            continue;
          }
        }

        const loc = resolveTier(card.location);
        if (!loc.keep) { stats.out_of_tier++; outOfTier++; continue; }

        // Count a role once per search, and note which other searches also
        // returned it. That overlap is what shows a redundant query.
        const searchedBy = idSearches.get(card.jobId) || new Set();
        if (searchedBy.has(idx)) continue;
        const earlier = searchedBy.size > 0;
        searchedBy.add(idx);
        idSearches.set(card.jobId, searchedBy);
        stats.kept++;
        keptIds.push(card.jobId);
        if (gateExp) stats.gate_trial++;
        if (earlier) { stats.dup_run++; continue; }

        const url = canonicalLinkedInUrl(card.jobId);
        if (isSeen(seenUrls, url, card.company, card.title, seenCompanyRoles)) {
          stats.dup_history++;
          dupes++;
          // A sweep sees live postings, so logging these shows which roles an
          // earlier drain cleared unread are still open.
          if (sweepOn) console.log(`  · SEEN\t${url}\t${card.company}\t${card.title}\t${card.location}\t${card.posted}`);
          continue;
        }

        // Generic title, `describe` mode: read the description and keep the role
        // only if it names a lane. A company already in the tracker skips this.
        let descLane = false;
        if (isGeneric && genericMode === 'describe' && !engaged) {
          if (descChecked >= maxDescribe || requests >= maxRequests) {
            // Not marked seen, so a later run reads it.
            descSkipped++;
            continue;
          }
          await sleep(delayMs + Math.floor(Math.random() * jitterMs));
          let text;
          try {
            text = await fetchDescription(card.jobId, onBackoff);
            requests++;
          } catch (err) {
            if (err.status === 429) {
              stopRateLimited();
              runRows.push({ search, stats, newByPage, keptIds });
              break outer;
            }
            errors.push({ query, location, page, error: `description ${card.jobId}: ${err.message}` });
            continue;
          }
          descChecked++;
          stats.desc_checked++;
          const result = describeGate(text);
          if (!result.pass) {
            markSeen(seenUrls, seenCompanyRoles, url, card.company, card.title);
            descFailed.push({
              url, title: card.title, company: card.company, source: 'linkedin-guest',
              status: 'skipped_desc', query, searchLoc: location + (remote ? ' [remote]' : ''), exp: [search.exp, gateExp].filter(Boolean).join('+'),
            });
            continue;
          }
          descPassed++;
          stats.desc_pass++;
          descLane = true;
        }

        markSeen(seenUrls, seenCompanyRoles, url, card.company, card.title);
        stats.new++;
        newByPage[page]++;
        newOffers.push({
          url,
          title: card.title,
          company: card.company,
          location: card.location,
          posted: card.posted,
          tier: loc.tier,
          titleGeneric: isGeneric,
          descLane,
          source: 'linkedin-guest',
          query,
          searchLoc: location + (remote ? ' [remote]' : ''),
          exp: [search.exp, gateExp].filter(Boolean).join('+'),
        });
      }

      process.stdout.write(
        `  ${label} — page ${page + 1}: ${cards.length} cards, ${newOffers.length} new so far\n`
      );

      // A short page is the last page. Stop rather than paging into emptiness.
      if (cards.length < RESULTS_PER_PAGE) break;
    }
    runRows.push({ search, stats, newByPage, keptIds });
  }

  if (!dryRun) {
    if (newOffers.length > 0) appendToPipeline(newOffers);
    appendToScanHistory([...newOffers, ...descFailed], date);
    appendToScanRuns(runRows.map(({ search, stats, newByPage, keptIds }) => ({
      run_id: runId,
      date,
      script: 'scan-linkedin',
      mode: search.mode,
      exp: search.exp,
      query: search.query,
      location: search.location,
      remote: search.remote ? 1 : 0,
      ...stats,
      pages_cap: search.pages,
      kept_sole: keptIds.filter(id => idSearches.get(id).size === 1).length,
      new_by_page: newByPage.map(n => n ?? 0).join(','),
      run_end: runEnd,
    })));
  }

  const byTier = newOffers.reduce((acc, o) => {
    const k = o.tier || '?';
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  const genericKept = newOffers.filter(o => o.titleGeneric).length;

  console.log(`\n${'━'.repeat(45)}`);
  console.log(`LinkedIn Scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`Requests made:         ${requests}${runEnd === 'rate_limited' ? ' (stopped early — rate limited)' : runEnd === 'request_cap' ? ' (stopped early — request cap)' : ''}`);
  if (backoffs > 0) console.log(`Rate-limit backoffs:   ${backoffs}`);
  console.log(`Cards seen:            ${totalCards}`);
  console.log(`Rejected by title:     ${titleRejected}`);
  console.log(`Generic titles kept:   ${genericKept} (flagged for triage)`);
  console.log(`Generic titles dropped: ${genericDropped}${keepGeneric ? ' (keep_generic_titles is on)' : ' — no lane in the title, company not in the tracker'}`);
  if (descChecked > 0 || descSkipped > 0) {
    console.log(`Descriptions read:     ${descChecked} (${descPassed} named a lane, ${descChecked - descPassed} did not${descSkipped ? `, ${descSkipped} left for a later run` : ''})`);
  }
  console.log(`Out of tier (dropped): ${outOfTier}`);
  console.log(`Duplicates:            ${dupes} skipped`);
  console.log(`New offers added:      ${newOffers.length}`);

  const byExp = newOffers.reduce((acc, o) => {
    const k = o.exp || 'standard';
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  if (Object.keys(byExp).some(k => k !== 'standard')) {
    console.log(`New by experiment:     ${Object.entries(byExp).map(([k, v]) => `${k}:${v}`).join('  ')}`);
  }

  if (newOffers.length > 0) {
    const summary = ['S', 'A', 'B', 'C', '?']
      .filter(t => byTier[t])
      .map(t => `${t}:${byTier[t]}`)
      .join('  ');
    console.log(`By location tier:      ${summary}   (? = unqualified remote)`);

    console.log('\nNew offers:');
    for (const o of [...newOffers].sort((a, b) => (a.tier || 'Z').localeCompare(b.tier || 'Z'))) {
      console.log(`  + [${o.tier || '?'}] ${o.company} | ${o.title} | ${o.location} | ${o.posted}${o.exp ? ` | ${o.exp}` : ''}${o.descLane ? ' | desc-lane' : ''}`);
    }
  }
  console.log(dryRun
    ? '\n(dry run — nothing saved, so no evidence was logged)'
    : `\nResults saved to ${PIPELINE_PATH} and ${SCAN_HISTORY_PATH}; ${runRows.length} search rows logged to data/scan-runs.tsv`);

  if (errors.length > 0) {
    console.log(`\nErrors (${errors.length}):`);
    for (const e of errors) console.log(`  ✗ ${e.query} / ${e.location} p${e.page}: ${e.error}`);
  }

  if (!dryRun) runPostScanReport();
  console.log('\n→ Run /job-hunt pipeline to evaluate new offers.');
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
