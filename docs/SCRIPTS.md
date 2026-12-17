# Scripts Reference

All scripts live in the project root as `.mjs` modules and are exposed via `npm run <name>`.

## Quick Reference

| Command | Script | Purpose |
|---------|--------|---------|
| `npm run doctor` | `doctor.mjs` | Validate setup prerequisites |
| `npm run verify` | `verify-pipeline.mjs` | Check pipeline data integrity |
| `npm run normalize` | `normalize-statuses.mjs` | Fix non-canonical statuses |
| `npm run dedup` | `dedup-tracker.mjs` | Remove duplicate tracker entries |
| `npm run merge` | `merge-tracker.mjs` | Merge batch TSVs into applications.md |
| `npm run pdf` | `generate-pdf.mjs` | Convert HTML to ATS-optimized PDF |
| `npm run sync-check` | `cv-sync-check.mjs` | Validate CV/profile consistency |
| `npm run liveness` | `check-liveness.mjs` | Test if job URLs are still active |
| `npm run scan` | `scan.mjs` | Zero-token portal scanner |
| `npm run archive` | `archive-tracker.mjs` | Move closed rows to `data/applications-archive.md` |
| `npm run sort` | `sort-tracker.mjs` | Sort both tracker files into status groups |
| — | `retire-stale.mjs` | Retire silent applications `✅` → `👻` |
| — | `triage.mjs` | Screen the inbox into `data/triage.md`; `--drain` clears what will never be read, `--keep` and `--except` set what stays |
| — | `prescreen.mjs` | Zero-token screen of LinkedIn roles before a model reads them: flags language, right-to-work, pay-floor, and years gates |
| — | `scan-linkedin.mjs` | Zero-token LinkedIn scanner, public endpoints, no account. Logs one evidence row per search |
| — | `analyze-scan.mjs` | Reads the scan evidence against the open experiments; `--note` records a round's insight |
| — | `analyze-scoring.mjs` | Does a pre-apply score predict a real conversation? Are recent applications replying less than older ones, by region? |
| — | `new-case-study.mjs` | Scaffold a case-study repo from `templates/case-study/`; `--add` adds modules to an existing one |

---

## doctor

Validates that all prerequisites are in place: Node.js >= 18, dependencies installed, Playwright chromium, required files (`cv.md`, `config/profile.yml`, `portals.yml`), fonts directory, and auto-creates `data/`, `output/`, `reports/` if missing.

```bash
npm run doctor
```

**Exit codes:** `0` all checks passed, `1` one or more checks failed (fix messages printed).

---

## verify

Health check for pipeline data integrity. Validates **both tracker files** — `data/applications.md` and `data/applications-archive.md` — against seven rules: canonical statuses (per `templates/states.yml`), no duplicate company+role pairs, all report links point to existing files, scores match `X.XX/5` / `N/A` / `DUP`, rows have proper pipe-delimited format, no pending TSVs in `batch/tracker-additions/`, and no markdown bold in scores.

```bash
npm run verify
```

**Exit codes:** `0` pipeline clean (zero errors), `1` errors found. Warnings (e.g. possible duplicates) do not cause a non-zero exit.

---

## normalize

Maps non-canonical statuses to their canonical equivalents and strips markdown bold and dates from the status column. Aliases like `Enviada` become `Aplicado`, `CERRADA` becomes `Descartado`, etc. DUPLICADO info is moved to the notes column.

```bash
npm run normalize             # apply changes
npm run normalize -- --dry-run  # preview without writing
```

Runs over both tracker files, one at a time. Creates a `.bak` backup of each before writing.

**Exit codes:** `0` always (changes or no changes).

---

## dedup

Removes duplicate entries from **both tracker files**, one file at a time, by grouping on normalized company name + fuzzy role match. A duplicate that spans the two files is a merge bug rather than a dedup one — `merge-tracker.mjs` checks the archive before opening a live row, and `verify-pipeline.mjs` reports any that slipped through. Keeps the entry with the highest score. If a removed entry had a more advanced pipeline status, that status is promoted to the keeper.

```bash
npm run dedup             # apply changes
npm run dedup -- --dry-run  # preview without writing
```

Creates a `.bak` backup before writing.

**Exit codes:** `0` always.

---

## merge

Merges batch tracker additions (`batch/tracker-additions/*.tsv`) into `data/applications.md`. Handles 9-column TSV, 8-column TSV, and pipe-delimited markdown formats. Detects duplicates by report number, entry number, and company+role fuzzy match. Higher-scored re-evaluations update existing entries in place.

Reads `data/applications-archive.md` too, but never writes it. An addition matching an archived row is reported and skipped rather than opened as a second live row — reviving a closed role is a judgment call, so it stays a manual move.

```bash
npm run merge                 # apply merge
npm run merge -- --dry-run    # preview without writing
npm run merge -- --verify     # merge then run verify-pipeline
```

Processed TSVs are moved to `batch/tracker-additions/merged/`.

**Exit codes:** `0` success, `1` verification errors (with `--verify`).

---

## pdf

Renders an HTML file to a print-quality, ATS-parseable PDF via headless Chromium. Resolves font paths from `fonts/`, normalizes Unicode for ATS compatibility (em-dashes, smart quotes, zero-width characters), and reports page count and file size.

```bash
npm run pdf -- input.html output.pdf
npm run pdf -- input.html output.pdf --format=letter   # US letter
npm run pdf -- input.html output.pdf --format=a4        # A4 (default)
```

**Exit codes:** `0` PDF generated, `1` missing arguments or generation failure.

---

## sync-check

Validates that the agentic-job-hunt setup is internally consistent: `cv.md` exists and is not too short, `config/profile.yml` exists with required fields, no hardcoded metrics in `modes/_shared.md` or `batch/batch-prompt.md`, and `article-digest.md` freshness (warns if older than 30 days).

```bash
npm run sync-check
```

**Exit codes:** `0` no errors (warnings allowed), `1` errors found.

---

## liveness

Tests whether job posting URLs are still live using headless Chromium. Detects expired patterns (e.g. "job no longer available"), HTTP 404/410, ATS redirect patterns, and apply-button presence. Supports multi-language expired patterns (English, German, French).

```bash
npm run liveness -- https://example.com/job/123
npm run liveness -- https://a.com/job/1 https://b.com/job/2
npm run liveness -- --file urls.txt
```

Each URL gets a verdict: `active`, `expired`, or `uncertain` with a reason.

**Exit codes:** `0` all URLs active, `1` any expired or uncertain.

---

## scan

Zero-token portal scanner. Hits ATS APIs (Greenhouse, Ashby, Lever) and career pages directly — no LLM tokens consumed. Reads `portals.yml` for target companies and search queries, outputs matching listings to stdout and optionally appends to `data/pipeline.md`.

```bash
npm run scan
```

Each real run appends one row per board to `data/scan-runs.tsv`.

**Exit codes:** `0` scan completed, `1` configuration error or no portals.yml found.

---

## analyze-scan

Reads what the scanners logged and reports each scan experiment's evidence against the amount it needs. Experiments, hypotheses and decision rules live in `data/scan-experiments.yml`.

```bash
node analyze-scan.mjs                          # latest round, per-query and per-location yield, every experiment
node analyze-scan.mjs --exp E1                 # one experiment
node analyze-scan.mjs --since 2026-01-15       # ignore older runs
node analyze-scan.mjs --note "text" --note-exp E1,E3   # append a dated entry to data/scan-insights.md
node analyze-scan.mjs --actions                # only the pending session actions
node analyze-scan.mjs --check                  # same, exit 1 when anything is pending
node analyze-scan.mjs --sample-failed E2       # 10 roles an experiment's description check rejected
```

`scan.mjs` and `scan-linkedin.mjs` run `analyze-scan.mjs --auto` themselves at the end of every real run. It writes a stats entry for each run that has none, prints each experiment's status, and lists the SESSION ACTIONS that need a person or agent. The list is recomputed from saved state, so a skipped action reappears after the next scan.

Inputs: `data/scan-runs.tsv` (one row per search, written by `scan.mjs` and `scan-linkedin.mjs`), `data/scan-history.tsv` (each role tagged with `query`, `exp`, `search_loc`), both tracker files, `data/outcomes.tsv`, and `data/pipeline.md`.

An experiment is READY when it has its minimum runs and new roles and, if its rule depends on what happened to the roles, most of them have been read. The script never edits `portals.yml`. The loop each scan session follows is in `modes/scan.md`.

**Exit codes:** `0` always, or `1` with `--check` when an action is pending.

---

## prescreen

Screens LinkedIn roles before any model reads a posting, so full evaluations go only to roles that survive. It fetches each posting's public text (cached in `.cache/jd/`), flags what a text search can find, and prints the sentence behind each flag. It never deletes anything.

```bash
node prescreen.mjs 4487160955 4488840803       # LinkedIn job ids
node prescreen.mjs --pipeline --since 2026-01-15   # every unchecked inbox row posted since
node prescreen.mjs --file ids.txt --json
```

- **Hard flags (drop):** closed, tier C, a required language you don't list, right-to-work or no sponsorship, stated pay below your floor, a years requirement at or above your gate, fixed-term.
- **Soft flags (rank lower):** prior history with the company, people management, consultancy or agency, domain gates, five or more stated years.

Your settings come from `config/profile.yml`: the `prescreen:` block (`languages`, `years_gate`, `soft_domains`, `work_authorization_unrestricted`, `floors`) and `compensation.floors_by_region`. See `config/profile.example.yml`.

**Exit codes:** `0` screen completed, `1` unexpected error.

---

## archive-tracker

Moves closed rows out of the live tracker and into `data/applications-archive.md`. Closed means `⏭️` skip, `❌` rejected, `🚫` discarded, `👻` ignored — every status that can no longer change.

```bash
node archive-tracker.mjs           # dry run: what would move
node archive-tracker.mjs --apply   # write both files and re-sort them
```

Rows move verbatim. Nothing is rewritten, rescored, or dropped, and the archive keeps the identical 12-column schema.

This is a split for reading, not a deletion. The archive holds the rejections and the silences, which is the entire input to `analyze-scoring.mjs` and most of `analyze-patterns.mjs`. Every script that analyses the record reads both files via `parseTrackerAll()` in `tracker-core.mjs`; every script that dedups against it checks both.

Re-opening an archived row has no script on purpose: move the line back to `data/applications.md` by hand and set its status.

**Exit codes:** `0` always (moved, or nothing to move).

---

## new-case-study

Scaffolds a take-home case-study repo at `~/Projects/{slug}-casestudy` from `templates/case-study/`: the core files plus any of the optional modules `analysis`, `prompts-log`, and `pdf`. `--mode` is required and picks the working mode, `candidate-drafts` or `claude-drafts`; template text that differs by mode is kept only for the chosen one. It refuses to write into a non-empty folder, never copies `settings.local.json`, and runs `git init` without committing. `modes/case-study.md` says which modules a case needs and what to fill in afterwards.

```bash
node new-case-study.mjs --company "Acme" --role "Senior PM" --mode candidate-drafts --with analysis,pdf
node new-case-study.mjs --slug acme --add prompts-log
node new-case-study.mjs --help
```
