#!/usr/bin/env node
/**
 * prescreen.mjs — zero-token screen of pipeline roles, run BEFORE any model reads a posting.
 *
 * Why: most full evaluations that end below the apply gate fail for reasons a text search
 * finds: a required language, "no sponsorship", a stated pay below your regional floor, a
 * closed posting, a company that already ghosted you. This script finds those and ranks the
 * rest, so full evaluations go only to roles that survive.
 *
 * It FLAGS, it never deletes. Every hard flag prints the sentence that triggered it, so a wrong
 * drop is visible in seconds. A role with no hard flag is a PASS and goes to stage 2 (a cheap
 * required-qualifications read), then to a full evaluation only if that also holds.
 *
 * Usage:
 *   node prescreen.mjs 4487160955 4488840803 ...        LinkedIn job ids (fetches guest JD text)
 *   node prescreen.mjs --file ids.txt                   one id per line
 *   node prescreen.mjs --pipeline --since 2026-01-15    every unchecked pipeline row posted since
 *   Options: --jd-dir DIR (cache, default .cache/jd)  --offline (use cache only)  --json
 *
 * Hard flags (drop): closed, tier C, a required language you don't list, right-to-work
 *   required, no sponsorship, stated pay below the regional floor, a years requirement at or
 *   above your years gate, fixed-term.
 * Soft flags (info, rank lower): prior history, people management, consultancy/agency, domain
 *   gates, stated years of 5 or more.
 *
 * Everything personal comes from config/profile.yml:
 *   prescreen.languages                      languages you work in (default: english)
 *   prescreen.years_gate                     hard flag at this many required years (default 10)
 *   prescreen.soft_domains                   domains that earn a soft flag
 *   prescreen.work_authorization_unrestricted  countries where right-to-work flags are ignored.
 *                                            Falls back to location.work_authorization.unrestricted,
 *                                            then to location.country.
 *   prescreen.floors                         yearly floors in EUR by country (or "london")
 *   compensation.floors_by_region            also read: {floor: "€95K", countries: [...]} bands
 * Pay in other currencies converts at the rough rates in FX below.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import yaml from 'js-yaml';
import { join } from 'path';
import { parseTrackerAll } from './tracker-core.mjs';
import { linkedinJobId } from './scan-core.mjs';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const JD_DIR = opt('jd-dir', join(ROOT, '.cache/jd'));
mkdirSync(JD_DIR, { recursive: true });

// ---- settings from config/profile.yml ---------------------------------------------------------
function loadProfile() {
  try { return yaml.load(readFileSync(join(ROOT, 'config/profile.yml'), 'utf8')) || {}; } catch { return {}; }
}
const PROFILE = loadProfile();
const PS = PROFILE.prescreen || {};
const lc = (xs) => (xs || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
const eurOf = (v) => {
  if (typeof v === 'number') return v;
  const k = String(v || '').match(/(\d+(?:\.\d+)?)\s*K/i);
  if (k) return Number(k[1]) * 1000;
  return Number(String(v || '').replace(/[^\d]/g, '')) || null;
};
function loadFloors() {
  const map = {};
  for (const band of Object.values(PROFILE.compensation?.floors_by_region || {})) {
    const eur = eurOf(band?.floor);
    if (eur) for (const c of lc(band.countries)) map[c] = eur;
  }
  for (const [k, v] of Object.entries(PS.floors || {})) { const eur = eurOf(v); if (eur) map[k.toLowerCase()] = eur; }
  return map;
}
const FLOORS = loadFloors();
const UNRESTRICTED = lc(PS.work_authorization_unrestricted
  || PROFILE.location?.work_authorization?.unrestricted
  || [PROFILE.location?.country]);
const SPOKEN = lc(PS.languages || ['english']);
const YEARS_GATE = Number(PS.years_gate ?? 10);
const SOFT_DOMAINS = lc(PS.soft_domains || ['gaming', 'ad tech', 'advertising', 'insurance', 'pharma', 'automotive', 'mainframe', 'clinical']);
const escapeRx = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DOMAIN_RX = SOFT_DOMAINS.length ? new RegExp(`\\b(${SOFT_DOMAINS.map(escapeRx).join('|')})\\w*`, 'gi') : null;

const COUNTRIES = ['austria', 'germany', 'switzerland', 'netherlands', 'ireland', 'denmark', 'sweden', 'norway',
  'finland', 'luxembourg', 'israel', 'france', 'belgium', 'spain', 'italy', 'poland', 'czechia', 'portugal', 'greece',
  'hungary', 'slovakia', 'slovenia', 'croatia', 'estonia', 'latvia', 'lithuania', 'romania', 'bulgaria', 'serbia',
  'united kingdom', 'ukraine', 'united states', 'canada', 'australia', 'india', 'singapore', 'japan', 'brazil', 'mexico'];
function countryOf(loc) {
  const l = (loc || '').toLowerCase();
  if (/\b(uk|england|scotland|wales|london)\b/.test(l)) return 'united kingdom';
  const named = COUNTRIES.find((c) => l.includes(c));
  if (named) return named;
  // US locations usually read "City, ST" with a state code and no country.
  if (/\b(usa|u\.s\.)\b/.test(l) || /,\s*[A-Z]{2}\s*$/.test((loc || '').trim())) return 'united states';
  return '';
}
function floorFor(country, loc) {
  if (/london/i.test(loc) && FLOORS.london) return FLOORS.london;
  return FLOORS[country] ?? null;
}

// ---- JD fetch / clean --------------------------------------------------------------------------
function clean(html) {
  let t = html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
  t = t.replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>|<\/div>/g, '\n').replace(/<[^>]+>/g, ' ');
  t = t.replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  t = t.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n');
  return t.split('\n').filter((l) => !/Email or phone|Password|Forgot password|Sign in|New to LinkedIn|User Agreement|Join or sign in|AI-powered|Am I a good fit|Tailor my resume|Use AI to assess|Report this job/.test(l)).join('\n');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJd(id) {
  const f = join(JD_DIR, `${id}.txt`);
  if (existsSync(f) && readFileSync(f, 'utf8').length > 300) return { text: readFileSync(f, 'utf8') };
  if (flag('offline')) return { text: '', error: 'not cached' };
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`, { headers: { 'user-agent': 'Mozilla/5.0' } });
    if (r.status === 200) { const t = clean(await r.text()); writeFileSync(f, t); await sleep(2500); return { text: t }; }
    if (r.status === 404) return { text: '', error: 'removed (404)' };
    await sleep(20000);
  }
  return { text: '', error: 'rate limited' };
}

// ---- detectors ---------------------------------------------------------------------------------
const SOFTEN = /\b(a plus|plus\b|nice to have|advantage|advantageous|beneficial|desirable|preferred|ideally|bonus|is a plus|would be great|not required|not mandatory)\b/i;
const LANGS = {
  german: /\b(german|deutsch)/i, dutch: /\b(dutch|nederlands)/i, french: /\b(french|fran[cç]ais)/i,
  spanish: /\b(spanish|espa[nñ]ol|castellano)/i, italian: /\b(italian|italiano)/i, swedish: /\b(swedish|svenska)/i,
  danish: /\b(danish|dansk)/i, czech: /\b(czech|[cč]e[sš]tina)/i, polish: /\b(polish|polski)/i,
  portuguese: /\b(portuguese|portugu[eê]s)/i, hebrew: /\b(hebrew|ivrit)/i, norwegian: /\b(norwegian|norsk)/i,
};
const FLUENT = /\b(fluent|fluency|native|business[- ]fluent|mother tongue|verhandlungssicher|muttersprach|flie[sß]end|c1|c2|excellent|very good|sehr gut|goede beheersing|vloeiend|required|mandatory|must)\b/i;
const NONENGLISH_ONLY = /\b(wij zoeken|je bent|jij|wat ga je doen|salaris|solliciteren|wir suchen|ihre aufgaben|dein profil|ihr profil|wir bieten|nous recherchons|vous serez|votre profil|buscamos|requisitos|ofrecemos)\b/i;

function sentences(t) { return t.split(/(?<=[.!?•\n])\s+/).map((s) => s.trim()).filter((s) => s.length > 8 && s.length < 500); }

function detect(text, ctx) {
  const hard = [], soft = [];
  const sents = sentences(text);
  const push = (arr, code, s) => arr.push({ code, why: s.slice(0, 160).replace(/\s+/g, ' ') });

  if (/no longer accepting applications/i.test(text)) push(hard, 'closed', 'No longer accepting applications');

  if (ctx.tier === 'C') push(hard, 'tier-C', `location ${ctx.location} is tier C (preference)`);

  // language: a fluency cue in the same sentence as a non-English language name, not softened
  for (const s of sents) {
    for (const [lang, rx] of Object.entries(LANGS)) {
      if (SPOKEN.includes(lang) || !rx.test(s)) continue;
      if (/\b(english)\b/i.test(s) && !/\b(and|und|en|et|y)\b.{0,15}(german|deutsch|dutch|nederlands|french|spanish|italian)/i.test(s) && !FLUENT.test(s)) continue;
      if (FLUENT.test(s) && !SOFTEN.test(s) && /\b(languages?|sprach\w*|fluen\w*|speak|spoken|written|communicat\w*|skills|kenntnisse|beheersing|knowledge|level|proficien\w*|c1|c2|native|required|mandatory)\b/i.test(s)) push(hard, `language:${lang}`, s);
    }
  }
  const lines = text.split('\n').slice(0, 40).join(' ');
  if (!['german', 'dutch', 'french', 'spanish'].some((l) => SPOKEN.includes(l)) && NONENGLISH_ONLY.test(text) && (text.match(NONENGLISH_ONLY) || []).length >= 2 && !/language:/.test(hard.map((h) => h.code).join())) push(hard, 'language:posting-not-in-English', 'posting body is in a non-English language');

  // right to work / sponsorship (ignored where you are unrestricted)
  if (!UNRESTRICTED.includes(ctx.country)) {
    const rtw = [
      /right to work/i, /work permit|work authori[sz]ation|eligib\w+ to work|legally (entitled|authori[sz]ed) to work/i,
      /(no|not|cannot|can't|unable to|do(?:es)? not|don't) (offer|provide|support|sponsor|consider)[^.]{0,40}(sponsor|visa)/i, /without (the need for )?(visa )?sponsorship/i,
      /(eu|european) (citizen|passport|national)s?\b/i, /citizen(ship)? (of|required)/i, /security clearance/i,
    ];
    for (const s of sents) {
      if (SOFTEN.test(s) && !/sponsor/i.test(s)) continue;
      if (/\bwill (sponsor)|visa sponsorship (is )?(available|offered|provided)|relocation support and visa|we (can|will) sponsor/i.test(s)) continue;
      if (/export (control|law|administration)|export license/i.test(s)) continue;
      if (/no (existing )?(right to work|work authori[sz]ation) (is )?(required|needed)/i.test(s)) continue;
      if (rtw.some((rx) => rx.test(s)) && (/right to work|sponsor|citizen|clearance|passport|national/i.test(s) || /(must|require|need|only|eligible|have|hold|valid|cannot|without)/i.test(s))) {
        push(hard, 'right-to-work', s); break;
      }
    }
  }

  // years gates
  const yrs = [];
  for (const s of sents) {
    const m = s.match(/(\d{1,2})\s*\+?\s*(?:-\s*\d+\s*)?(?:or more\s+)?years?/i);
    if (m && /(experience|expertise|track record|background)/i.test(s) && !SOFTEN.test(s)) yrs.push({ n: Number(m[1]), s });
  }
  const maxYrs = yrs.sort((a, b) => b.n - a.n)[0];
  if (maxYrs && maxYrs.n >= YEARS_GATE) push(hard, `years>=${YEARS_GATE}`, maxYrs.s);
  else if (maxYrs && maxYrs.n >= 5) push(soft, `years:${maxYrs.n}`, maxYrs.s);

  // stated pay vs floor
  const pay = parsePay(text, ctx);
  if (pay) {
    const fl = floorFor(ctx.country, ctx.location);
    ctx.pay = pay;
    if (fl && pay.maxEur < fl) push(hard, 'pay<floor', `stated about EUR ${Math.round(pay.minEur / 1000)}-${Math.round(pay.maxEur / 1000)}K vs floor EUR ${fl / 1000}K (${pay.raw})`);
  }

  // soft flags
  const mg = sents.find((s) => /(direct reports|people management|manage (a )?team|line manage|mentor(ing)? (and )?(coach|product managers)|build(ing)? (and lead|a team)|hiring and managing|lead(ing)? a team of)/i.test(s) && !SOFTEN.test(s));
  if (mg) push(soft, 'people-mgmt', mg);
  const ag = sents.find((s) => /(our clients|client projects|our consultants|staffing|recruit(ment|ing) (agency|partner)|on behalf of our client|our customer in|for our client)/i.test(s) && !/^Industries/i.test(s));
  if (ag) push(soft, 'consultancy/agency', ag);
  const dm = DOMAIN_RX ? text.match(DOMAIN_RX) : null;
  if (dm) { const top = [...new Set(dm.map((x) => x.toLowerCase()))].slice(0, 4).join(', '); if ((dm.length >= 3)) push(soft, 'domain-gate?', `mentions: ${top} (x${dm.length})`); }
  if (/(fixed[- ]term|parental leave cover|maternity cover|12[- ]month contract|temporary)/i.test(text)) push(hard, 'fixed-term', 'fixed-term or cover role');

  return { hard, soft, pay };
}

// ---- pay parser --------------------------------------------------------------------------------
const FX = { EUR: 1, GBP: 1.16, USD: 0.86, CHF: 1.07, SEK: 0.091, DKK: 0.134, PLN: 0.235, CZK: 0.04, NOK: 0.085, ILS: 0.25, NIS: 0.25 };
function parsePay(text, ctx) {
  const sym = { '€': 'EUR', '£': 'GBP', '$': 'USD' };
  const rx = /(?:(€|£|\$|EUR|GBP|USD|CHF|SEK|DKK|PLN|CZK|NOK|ILS|NIS)\s?)(\d{1,3}(?:[.,\s]\d{3})+(?:,\d{2})?|\d{2,3}(?:\.\d)?\s?[kK]|\d{4,6})(?:\s?(?:-|–|to|bis|und)\s?(?:€|£|\$|EUR|GBP|USD|CHF|SEK|DKK|PLN|CZK|NOK|ILS|NIS)?\s?(\d{1,3}(?:[.,\s]\d{3})+(?:,\d{2})?|\d{2,3}(?:\.\d)?\s?[kK]|\d{4,6}))?(.{0,60})/g;
  const num = (v) => { if (!v) return null; let s = v.replace(/\s/g, '').replace(/[.,]\d{2}$/, (x) => (/^[.,]00$/.test(x) ? '' : x)); if (/k$/i.test(s)) return parseFloat(s) * 1000; return Number(s.replace(/[.,](?=\d{3})/g, '')); };
  let best = null;
  for (const m of text.matchAll(rx)) {
    const cur = sym[m[1]] || m[1].toUpperCase();
    let lo = num(m[2]), hi = num(m[3]) ?? lo;
    if (!lo || lo < 1000) continue;
    const tail = (m[4] || '').toLowerCase();
    const monthly = /(per month|monthly|\/month|a month|pro monat|bruto per maand|per maand|\/mo\b)/.test(tail) || (lo < 15000 && ['EUR', 'GBP', 'USD', 'CHF'].includes(cur) && /month|maand|monat/i.test(text.slice(Math.max(0, m.index - 80), m.index + 120)));
    if (monthly) { lo *= 12; hi *= 12; }
    const rate = FX[cur] ?? 1;
    const cand = { minEur: lo * rate, maxEur: hi * rate, raw: m[0].trim().slice(0, 60), cur };
    if (cand.maxEur < 12000 || cand.maxEur > 900000) continue;
    if (!best || cand.maxEur > best.maxEur) best = cand; // JD may list several locations: keep the highest band
  }
  // multi-location bands (e.g. US vs Lisbon): only trust a band if the JD gives a single one
  const bands = [...text.matchAll(rx)].length;
  if (best && bands > 3) best.multi = true;
  return best;
}

// ---- prior history -----------------------------------------------------------------------------
const norm = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/\b(gmbh|ag|inc|ltd|group|se|sa|bv|llc|plc|labs|software|the)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
let TRACK = [];
function priors(company) {
  const c = norm(company);
  if (!c) return [];
  return TRACK.filter((r) => { const n = norm(r.company); return n && n.length > 3 && (n === c || n.startsWith(c + ' ') || c.startsWith(n + ' ')); });
}

// ---- input rows --------------------------------------------------------------------------------
function pipelineRows() {
  const since = opt('since', '0000-00-00');
  const rows = [];
  for (const l of readFileSync(join(ROOT, 'data/pipeline.md'), 'utf8').split('\n')) {
    if (!l.startsWith('- [ ]')) continue;
    const p = l.replace('- [ ] ', '').split(' | ').map((x) => x.trim());
    const posted = (l.match(/posted (\d{4}-\d{2}-\d{2})/) || [])[1] || '';
    if (posted < since) continue;
    rows.push({ url: p[0], company: p[1], title: p[2], location: p[3], tier: (l.match(/tier ([SABC])/) || [])[1] || '', posted });
  }
  return rows;
}

async function main() {
  TRACK = parseTrackerAll(ROOT);
  const pipe = new Map();
  for (const r of pipelineRows()) { const id = linkedinJobId(r.url); if (id) pipe.set(id, r); }
  let ids = args.filter((a) => /^\d{8,}$/.test(a));
  const f = opt('file'); if (f) ids.push(...readFileSync(f, 'utf8').split(/\s+/).filter(Boolean));
  if (flag('pipeline')) ids.push(...[...pipe.keys()]);
  ids = [...new Set(ids)];

  const out = [];
  for (const id of ids) {
    const meta = pipe.get(id) || {};
    const { text, error } = await getJd(id);
    const head = text.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 4);
    const company = meta.company || head[1] || '?', title = meta.title || head[0] || '?', location = meta.location || head[2] || '';
    const ctx = { country: countryOf(location), location, tier: meta.tier || '' };
    if (error) { out.push({ id, company, title, location, verdict: 'NO-TEXT', hard: [{ code: error, why: error }], soft: [] }); continue; }
    const { hard, soft } = detect(text, ctx);
    const pr = priors(company);
    const bad = pr.filter((r) => /[❌👻🚫]/u.test(r.status || ''));
    const open = pr.filter((r) => /✅|🎯|📬|💰/u.test(r.status || ''));
    if (bad.length) soft.push({ code: 'prior:rejected/ghosted/closed', why: bad.slice(0, 3).map((r) => `${r.role} ${r.status} ${r.date}`).join('; ') });
    if (open.length) soft.push({ code: 'prior:OPEN application', why: open.slice(0, 2).map((r) => `${r.role} ${r.status} ${r.date}`).join('; ') });
    const score = soft.length;
    out.push({ id, company, title, location, tier: ctx.tier, verdict: hard.length ? 'DROP' : 'PASS', hard, soft, pay: ctx.pay, score });
  }

  if (flag('json')) { console.log(JSON.stringify(out, null, 1)); return; }
  const pass = out.filter((o) => o.verdict === 'PASS').sort((a, b) => a.score - b.score);
  const drop = out.filter((o) => o.verdict !== 'PASS');
  console.log(`# Prescreen: ${out.length} roles, ${pass.length} PASS, ${drop.length} DROP/NO-TEXT\n`);
  console.log('## PASS (go to stage 2; fewest soft flags first)\n');
  for (const o of pass) console.log(`- **${o.company}** | ${o.title} | ${o.location} | https://www.linkedin.com/jobs/view/${o.id}\n  soft: ${o.soft.map((s) => `${s.code}${s.why ? ` ("${s.why.slice(0, 90)}")` : ''}`).join('; ') || 'none'}${o.pay ? `\n  stated pay: ~EUR ${Math.round(o.pay.minEur / 1000)}-${Math.round(o.pay.maxEur / 1000)}K (${o.pay.raw})` : ''}`);
  console.log('\n## DROP (review the quoted sentence; a wrong drop is yours to rescue)\n');
  for (const o of drop) console.log(`- ${o.company} | ${o.title} | ${o.location} | ${o.id}\n  ${o.hard.map((h) => `${h.code}: "${h.why}"`).join('\n  ')}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
