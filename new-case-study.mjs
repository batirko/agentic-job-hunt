#!/usr/bin/env node

/**
 * new-case-study.mjs — scaffold a case-study repo from templates/case-study/
 *
 * Usage:
 *   node new-case-study.mjs --company "Acme" --role "Senior PM" --mode candidate-drafts [--with analysis,prompts-log,pdf]
 *   node new-case-study.mjs --slug acme --add pdf          # add modules to an existing repo
 *
 * Flags:
 *   --company  Company name, as it reads in prose. Required when creating.
 *   --role     Role title. Optional; left as a placeholder when absent.
 *   --mode     Working mode, required when creating:
 *                candidate-drafts  the candidate drafts, Claude critiques. Gates run on the clock.
 *                claude-drafts     Claude drafts as the candidate's stand-in; the candidate owns it
 *                                  through a walkthrough, a cold quiz, and a rewrite in their words.
 *   --slug     Folder slug. Defaults to the company name in kebab-case.
 *   --dest     Target folder. Defaults to ~/Projects/{slug}-casestudy.
 *   --with     Optional modules to include when creating: analysis, prompts-log, pdf.
 *   --add      Optional modules to add to an existing repo. Never overwrites a file.
 *   --no-git   Skip `git init`.
 *   --dry-run  Print what would be written, write nothing.
 *
 * Rules, and why:
 *   - Refuses to create into a non-empty folder, so a live case study is never overwritten.
 *   - Never copies settings.local.json: agent permission lists can hold API keys in plain text.
 *   - Template folders named `claude-skills` and `gitignore` become `.claude/skills` and
 *     `.gitignore` on copy. Stored undotted so Claude Code doesn't load the template's
 *     skills inside agentic-job-hunt, and so the template's ignore rules don't apply here.
 *   - --mode has no default. Each mode runs different gates, and a repo built for one mode
 *     and worked in the other skips every gate instead of adapting them. Template text that
 *     differs by mode sits between `<!-- mode: NAME -->` and `<!-- /mode -->` lines; the
 *     script keeps the chosen mode's blocks and drops the rest.
 *   - Fills {{COMPANY}} {{ROLE}} {{SLUG}} {{DATE}} {{JOB_HUNT}} {{CANDIDATE}} {{MODE}}. The candidate's
 *     first name comes from config/profile.yml, so the template holds no personal data.
 *     Everything that needs
 *     judgement (the brief, the role summary, references) is filled by the agent afterwards,
 *     per modes/case-study.md.
 *   - Runs `git init` but never commits. Committing is the user's call.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { dirname, join, relative } from 'path';
import { homedir } from 'os';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = join(ROOT, 'templates', 'case-study');
const MODULES = ['analysis', 'prompts-log', 'pdf'];
const MODES = {
  'candidate-drafts': name => `candidate drafts: ${name} drafts, Claude critiques`,
  'claude-drafts': name => `Claude drafts: Claude drafts as ${name}'s stand-in, ${name} owns the result`,
};
const NEVER_COPY = new Set(['settings.local.json', '.DS_Store']);
const RENAME = { 'claude-skills': join('.claude', 'skills'), gitignore: '.gitignore' };
const TEXT_EXT = /\.(md|mjs|js|json|yml|yaml|txt)$|(^|\/)\.gitignore$/;

function parseArgs(argv) {
  const args = { git: true, dryRun: false, with: [], add: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) die(`${a} needs a value`);
      return v;
    };
    if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--company') args.company = next();
    else if (a === '--role') args.role = next();
    else if (a === '--mode') args.mode = next();
    else if (a === '--slug') args.slug = next();
    else if (a === '--dest') args.dest = next();
    else if (a === '--with') args.with = next().split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--add') args.add = next().split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--no-git') args.git = false;
    else if (a === '--dry-run') args.dryRun = true;
    else die(`Unknown flag: ${a}`);
  }
  return args;
}

function die(msg) {
  console.error(`new-case-study: ${msg}`);
  process.exit(1);
}

function slugify(s) {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function tildify(p) {
  const home = homedir();
  return p.startsWith(home) ? '~' + p.slice(home.length) : p;
}

// Map a template-relative path to its destination-relative path.
function destPath(rel) {
  return rel.split('/').map(part => RENAME[part] ?? part).join('/');
}

function listFiles(dir, base = dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (NEVER_COPY.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, base));
    else out.push(relative(base, full));
  }
  return out;
}

// Keep the chosen mode's blocks, drop the others, and remove the marker lines.
function applyMode(text, mode, file) {
  return text.replace(/^[ \t]*<!-- mode: ([a-z-]+) -->\n([\s\S]*?)^[ \t]*<!-- \/mode -->\n?/gm, (_, m, body) => {
    if (!MODES[m]) die(`Unknown mode block "${m}" in ${file}`);
    if (!mode) die(`${file} has mode-specific text; pass --mode (${Object.keys(MODES).join(' or ')})`);
    return m === mode ? body : '';
  });
}

function fill(text, tokens, file) {
  const filled = text.replace(/\{\{(COMPANY|ROLE|SLUG|DATE|JOB_HUNT|CANDIDATE|MODE)\}\}/g, (_, k) => tokens[k]);
  return applyMode(filled, tokens.MODE_KEY, file);
}

function copyLayer(srcDir, dest, tokens, { overwrite, dryRun }) {
  const written = [];
  const skipped = [];
  for (const rel of listFiles(srcDir)) {
    const target = join(dest, destPath(rel));
    if (existsSync(target) && !overwrite) {
      skipped.push(relative(dest, target));
      continue;
    }
    const raw = readFileSync(join(srcDir, rel));
    const data = TEXT_EXT.test(destPath(rel)) ? fill(raw.toString('utf-8'), tokens, rel) : raw;
    if (!dryRun) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
    written.push(relative(dest, target));
  }
  return { written, skipped };
}

// First name from config/profile.yml (candidate.full_name). No YAML dependency for one field.
function candidateName() {
  try {
    const yml = readFileSync(join(ROOT, 'config', 'profile.yml'), 'utf-8');
    const m = yml.match(/^\s+full_name:\s*["']?([^"'\n]+)/m);
    if (m) return m[1].trim().split(/\s+/)[0];
  } catch { /* fresh setup without a profile */ }
  return 'The candidate';
}

function checkModules(list) {
  for (const m of list) {
    if (!MODULES.includes(m)) die(`Unknown module "${m}". Known: ${MODULES.join(', ')}`);
  }
}

const args = parseArgs(process.argv.slice(2));

if (args.help) {
  const header = readFileSync(fileURLToPath(import.meta.url), 'utf-8').match(/\/\*\*([\s\S]*?)\*\//)[1];
  console.log(header.replace(/^ \* ?/gm, '').trim());
  process.exit(0);
}

if (!existsSync(join(TEMPLATE, 'core'))) die(`Template not found at ${TEMPLATE}/core`);

const adding = Array.isArray(args.add);
if (!adding && !args.company) die('--company is required (or use --add on an existing repo)');
const slug = args.slug || (args.company ? slugify(args.company) : null);
if (!slug && !args.dest) die('--slug or --dest is required with --add');
const dest = args.dest || join(homedir(), 'Projects', `${slug}-casestudy`);

if (!adding && !args.mode) die(`--mode is required: ${Object.keys(MODES).join(' or ')}. See modes/case-study.md step 1`);
if (args.mode && !MODES[args.mode]) die(`Unknown mode "${args.mode}". Known: ${Object.keys(MODES).join(', ')}`);

const candidate = candidateName();
const tokens = {
  COMPANY: args.company || slug,
  ROLE: args.role || '{role}',
  SLUG: slug || 'case',
  DATE: new Date().toISOString().slice(0, 10),
  JOB_HUNT: tildify(ROOT),
  CANDIDATE: candidate,
  MODE: args.mode ? MODES[args.mode](candidate) : '{mode}',
  MODE_KEY: args.mode,
};

const prefix = args.dryRun ? '[dry run] ' : '';

if (adding) {
  checkModules(args.add);
  if (!existsSync(dest)) die(`${dest} doesn't exist. Create the repo first.`);
  for (const m of args.add) {
    const { written, skipped } = copyLayer(join(TEMPLATE, 'modules', m), dest, tokens, { overwrite: false, dryRun: args.dryRun });
    console.log(`${prefix}Module ${m}: added ${written.length} file(s)${written.length ? ': ' + written.join(', ') : ''}`);
    if (skipped.length) console.log(`  kept existing: ${skipped.join(', ')}`);
  }
  process.exit(0);
}

checkModules(args.with);
if (existsSync(dest) && readdirSync(dest).length > 0) {
  die(`${dest} exists and isn't empty. Pick another --slug or --dest, or use --add.`);
}

const all = [];
for (const layer of [join(TEMPLATE, 'core'), ...args.with.map(m => join(TEMPLATE, 'modules', m))]) {
  all.push(...copyLayer(layer, dest, tokens, { overwrite: true, dryRun: args.dryRun }).written);
}

if (args.git && !args.dryRun) {
  try {
    execFileSync('git', ['init', '-q'], { cwd: dest, stdio: 'ignore' });
  } catch {
    console.warn('git init failed; the files are in place, run it by hand.');
  }
}

console.log(`${prefix}Created ${tildify(dest)} with ${all.length} files.`);
console.log(`Modules: core${args.with.length ? ', ' + args.with.join(', ') : ''}. Mode: ${args.mode}.`);
console.log('Next, per modes/case-study.md step 3: fill references.md, the role block in CLAUDE.md,');
console.log('the brief (if it has arrived), and the status block in plan.md. Draft the clarifying');
console.log('questions email in agentic-job-hunt for the user to send.');
