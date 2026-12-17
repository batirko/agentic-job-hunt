# Mode: case-study — Scaffold and run a take-home case study

Run this when the user says a company sent, or will send, a case study, take-home task, assignment, or presentation brief. Also run it when the user asks to create a case-study repo.

Each case study gets its own repo, `~/Projects/{slug}-casestudy`, generated from `templates/case-study/` by `new-case-study.mjs`. agentic-job-hunt holds the method and the scaffold. The case-study repo holds the work. The user works on the case inside that repo, in a separate session.

This mode covers three moments: creating the repo, checking in during the work, and the debrief after the round.

---

## Required reading, before scaffolding

| File | Why |
|---|---|
| `interview-prep/case-study-lessons.md` | Past case studies, how each ended, and the standing lessons. The method below exists because of them |
| `interview-prep/interview-feedback-log.md` | The delivery findings. A case-study round is the purest form of the failing case: a prompt, a blank page, a panel |
| `interview-prep/seniority-playbook.md` | Required for all interview work. Pull the interviewer role map for the presenting stage |
| `interview-prep/method-profile.md` | For the `claude-drafts` mode and a blind rerun: how the candidate works on a case. The repo confirms it with the user at gate 1 |
| `interview-prep/{company}-*.md` | Existing prep docs. They often say what the interviewer cares about and what the presentation will decide |
| `reports/{###}-{company}-*.md`, the tracker row, `data/outcomes.tsv` | Role, archetype, gaps, comp, process stage |

---

## Step 1 — Choose the mode and size the case

### The working mode

Ask the user which mode the case runs in. Each mode has its own gates, and a repo built for one mode but worked in the other skips every gate instead of adapting them. Neither mode is the default yet, so don't pick for the user.

| Mode | Who drafts | How the candidate owns the work |
|---|---|---|
| `candidate-drafts` | The candidate drafts. Claude critiques | Their own drafting. Gates run on the clock, with an event for each in case the clock is dropped |
| `claude-drafts` | Claude drafts as the candidate's stand-in | A walkthrough, a quiz answered cold, and a rewrite in their own words, then the rehearsal gate |

`claude-drafts` fits when time is short, for example two cases at once. It's out when the brief forbids AI-drafted work.

### The modules

Decide which optional modules the repo needs. The core is always included.

| Module | Include when |
|---|---|
| _(core)_ | Always: instructions, brief, plan, scratch notes, deliverable, talk track, references, debrief, the review skill |
| `analysis` | The brief ships data, or the problem needs research across several topics. A small task usually doesn't |
| `prompts-log` | The brief asks for, or grades, how AI was used |
| `pdf` | The submission is a document file (PDF), not a live presentation or a doc link |

If the brief hasn't arrived, scaffold the core now and add modules later with `--add`. If the submission lives in a shared doc outside the repo, `deliverable.md` holds the link and the repo's `plan.md` stays the content source.

## Step 2 — Scaffold

```bash
node new-case-study.mjs --company "{Company}" --role "{Role}" --mode {candidate-drafts|claude-drafts} [--with analysis,prompts-log,pdf]
```

The script copies the core and the chosen modules, keeps the chosen mode's text, fills the name tokens, renames the skill and gitignore folders, and runs `git init`. It refuses to write into a non-empty folder. It never copies local settings files, which can hold API keys. Run `node new-case-study.mjs --help` for every flag.

## Step 3 — Fill the context from agentic-job-hunt

The new repo can't see this session. Copy what it needs into its files, so the case-study session starts with full context:

1. **`references.md`:** the agentic-job-hunt paths for this company: report, prep docs, transcripts, tracker row, outcomes row. Add a three-to-six-line summary of what each interviewer has said they care about, with the source. Name who will be in the presentation round.
2. **`task-context/brief.md`:** the brief, word for word, if it has arrived. Note how it arrived, the due time, the submission method, and the format limits. Keep any original file (PDF, image) in `task-context/` too.
3. **`CLAUDE.md`:** fill the role summary and the lessons section (the standing lessons from `case-study-lessons.md`, one line each). Once the brief is in, fill the key data points. Only numbers from the brief go there.
4. **`plan.md`:** set the time budget and the gate times from the brief. If the user drops the clock, write "no clock": the gates then fire at their events. If the brief hasn't arrived, set the status to waiting.
5. **The clarifying questions:** draft the email here, in agentic-job-hunt, and hand it to the user to send before the repo session starts. Always ask what the presentation should help the company decide. Add what the brief leaves open, including how to submit. Record the questions in the repo's `plan.md`. A checkbox inside the repo doesn't get done, which is why the draft happens here.

Then tell the user the repo path, the email to send, and the first move: open a session in that folder.

## Step 4 — The method inside the repo

The case-study session doesn't read this file, so the method lives in the template, once:

- `templates/case-study/core/CLAUDE.md`: Claude's role in the repo and the standing rules.
- `templates/case-study/core/plan.md`: each mode's gates, the steps with done criteria, the alternative plans, the outside-review rules, the promotion check, and the deliverable shape.
- `templates/case-study/core/talk-track.md`: the 90-second thesis, the numbers card, the timed script, the transcribed answers to likely questions, and the rehearsal log.
- `templates/case-study/core/handoff.md` and the `session-log` skill: what carries from one session to the next.

Text that differs by mode sits between `<!-- mode: NAME -->` and `<!-- /mode -->` lines, and the script keeps only the chosen mode's.

To change the method, edit those files. Repos already scaffolded keep their copy.

## Step 5 — Check-ins from agentic-job-hunt

When the user asks for status from this project, read the repo's `plan.md` and `checkpoints.md` and report where it stands against the next gate. Don't edit the case-study repo from here unless the user asks.

## Step 5b — Optional: a blind rerun as a benchmark

A blind rerun works the same case end to end in a second, fenced repo, without access to the main work. An outside judge then compares the two final documents, and the user decides what to merge. It finds gaps the main work can't see in itself. Offer it only when the case is high-stakes and there's time left for a merge. It's one outside review at the draft stage, not an extra one.

1. **Scaffold it:** `node new-case-study.mjs --company "{Company}" --slug {slug}-rerun --mode claude-drafts`.
2. **Give it only what existed before the case work:** the brief word for word, the pre-case context from `references.md`, the standing lessons, and `interview-prep/method-profile.md`. Check that none of it holds case content.
3. **Fence it:** its `CLAUDE.md` lists every path it must never read: the main repo, the main repo's session logs, case files in Downloads, and any repo or memory that describes the main framing. Keep the setup notes outside the rerun repo.
4. **Compare fairly:** final document against final document. Strip the authorship lines and label them A and B. Give both the same grader prompt: the brief, who grades, and the rubric. Run two fresh judge sessions, swapping the order.
5. **Check the verdict:** a judge's first verdict can flip after one counterpoint. Claude checks each claimed gap against the brief before the user decides. Also compare what the judge can't see: whether the user can defend each version without notes, and how long each took.
6. **Merge in the main repo:** the user picks what to take. Record the merge in the main `plan.md`, with who decided and when.

## Step 6 — After the round

1. If there's a recording, run `interview-debrief` on it as usual. If there isn't, ask the user to dictate a debrief within 24 hours against the headings in the repo's `debrief.md`, and grade only what the dictation supports.
2. Fill the repo's `debrief.md`: what was asked, what landed, what slipped, the grade.
3. Append a dated entry to `interview-prep/case-study-lessons.md`. Change its standing lessons only when two rounds agree.
4. Update the tracker row and `data/outcomes.tsv` as for any round.
5. If a lesson changes the method itself, update this file and `templates/case-study/` in the same session, and say what changed.

---

## Don't

- Don't put personal content in `templates/case-study/` or this file. They're system files and get ported to the public template. Personal lessons go in `interview-prep/case-study-lessons.md`.
- Don't copy `.claude/settings.local.json` from any earlier case-study repo. Permission lists in those files can hold API keys in plain text.
- Don't scaffold more than the case needs. A small task gets the core only.
- Don't publish the deliverable as an artifact unless the user asks.
