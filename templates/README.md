# Templates

System-layer template files used by agentic-job-hunt scripts and modes. An upstream pull can change them, so put your customizations in the user-layer files instead (see DATA_CONTRACT.md).

## Files

| File | Used By | Purpose |
|------|---------|---------|
| `cv-template.html` | `generate-pdf.mjs` | HTML/CSS template for ATS-optimized CV PDFs |
| `portals.example.yml` | Onboarding | Example portal scanner configuration (copy to `portals.yml` to activate) |
| `case-study/` | `new-case-study.mjs`, `modes/case-study.md` | Scaffold for a take-home case-study repo: `core/` always, `modules/{analysis,prompts-log,pdf}/` on request |
| `states.yml` | `verify-pipeline.mjs`, `normalize-statuses.mjs`, `merge-tracker.mjs` | Canonical application states and their aliases |

### cv-template.html

The HTML template rendered by Playwright into PDF. Uses placeholder tokens (`{{NAME}}`, `{{SUMMARY_TEXT}}`, `{{EXPERIENCE}}`, etc.) that the PDF pipeline fills at generation time.

**Design:** Space Grotesk headings + DM Sans body, single-column ATS-safe layout, self-hosted fonts from `fonts/`.

**Customization:** Edit this file to change colors, spacing, or section order. The placeholder tokens are documented in `batch/batch-prompt.md` under "Template placeholders."

### portals.example.yml

Pre-configured portal scanner with 45+ tracked companies and search queries. Contains title filters, company career page URLs, Greenhouse API endpoints, and WebSearch queries.

**To activate:** Copy to project root as `portals.yml` and customize `title_filter.positive` keywords for your target roles. Add or remove companies as needed.

### states.yml

Defines the 8 canonical application states (`Evaluated`, `Applied`, `Responded`, `Interview`, `Offer`, `Rejected`, `Discarded`, `SKIP`) with aliases for common variants. All pipeline scripts validate statuses against this file.

**Do not rename states** -- the dashboard and all scripts depend on these exact IDs. You can add aliases if you encounter new variants that should map to an existing state.

### case-study/

The files every new case-study repo starts from. `new-case-study.mjs` copies `core/` plus the modules a case needs, keeps the text for the chosen working mode (`candidate-drafts` or `claude-drafts`), and fills the name tokens. Folders named `claude-skills` and `gitignore` become `.claude/skills` and `.gitignore` in the new repo. `modes/case-study.md` explains the method.

**Third-party skills.** Two skills in `core/claude-skills/` come from other authors. `skills.lock.json` records each source:

| Skill | Source | License |
|---|---|---|
| `product-prioritization` | [nearai/ironclaw](https://github.com/nearai/ironclaw/tree/staging/skills/product-prioritization) | Apache-2.0 |
| `review-strategy` | github.com/nickgiro/claude-skills (no longer reachable) | Not stated |

`session-log` is part of this project.
