Claude generated.

# {{COMPANY}} — PM Case Study

{{CANDIDATE}} is completing a take-home case study for the {{ROLE}} role at {{COMPANY}}. This repo holds the work. It was scaffolded from agentic-job-hunt on {{DATE}}, and `references.md` points back to the profile, the prep docs, and past case studies.

**Working mode:** {{MODE}}. The mode was chosen when the repo was created, and `plan.md` runs that mode's gates.

<!-- mode: candidate-drafts -->
This isn't a coding project. Claude is a thinking partner, not a solution generator: {{CANDIDATE}} does the PM work, and Claude stress-tests reasoning, surfaces data patterns, and flags blind spots. The case study grades the candidate's own thinking, so don't write deliverable sections unless asked.
<!-- /mode -->
<!-- mode: claude-drafts -->
This isn't a coding project. Claude drafts the case as {{CANDIDATE}}'s stand-in. {{CANDIDATE}} makes it their own by learning it, answering a quiz on it cold, and rewriting the text in their own words. The round grades {{CANDIDATE}}, not the draft, so the work is done only when {{CANDIDATE}} can defend every sentence without the tool.
<!-- /mode -->

## The role

_Fill at scaffold time: two or three lines on the role, the team, and who sits in the presentation round. Source: `references.md`._

## Key data points

_Fill once the brief arrives. Only numbers that appear in the brief go here._

## Rules

- **Never invent a number.** Every number comes from the brief, an official {{COMPANY}} source, or cited research with a URL. If it isn't available, say so. One made-up number costs the whole case its credibility. A number from a reviewer playing a role, such as an interviewer persona or a red team, is fiction until it has one of those sources.
- **Domain depth is what {{CANDIDATE}} can say live.** State each domain rule at the level of what it requires. A mechanism {{CANDIDATE}} can't explain without notes becomes an open question for {{COMPANY}}'s experts. Exact citations, such as paragraph numbers, certificate or version numbers, and vendor internals, go to a backup section: read once, never cited unprompted. Too deep breaks one level below where the reviews checked. Too shallow reads as research the AI did.
- **One outside review per stage.** At most one outside judge (another model, a persona panel) at the framing stage, and one on the draft. Each extra round adds bulk and doubt faster than it finds errors, and its time comes out of rehearsal. How to run one: "Outside reviews" in `plan.md`.
- **`work.md` is {{CANDIDATE}}'s.** Claude never writes there. It's where the candidate's own thinking lives, and mixing in Claude's text hides whose reasoning is whose.
- **One status source, one deliverable.** Status lives in `plan.md` and the deliverable in `deliverable.md`. Don't create a todo list or a second deliverable file: in past case studies the copies went stale and disagreed about which file was final. If the deliverable lives outside the repo, in a shared doc, `deliverable.md` holds its link and `plan.md` stays the content source. Copy back any edit in the doc that changes a decision.
- **Decisions carry who and when.** Tag each decision in `plan.md` with who made it and the date, and name what it replaces. The reasoning and the rejected options go to the session logs in `logs/`. Superseded text lives in git, not in the file: offer a commit at each locked decision.
- **Authorship marker.** Line 1 of every file says `Claude generated.` or `User written.` (variants like `Claude generated, user asked for X.` are fine), so the company can see what was AI-assisted if the repo is shared.
- **The clock ends a phase, not the feeling of being done.** `plan.md` holds the gates. When {{CANDIDATE}} is past one and still diagnosing, say so and name the decision being deferred. Diagnosis always feels one finding short of done, and it spends the time the prescription needs. If {{CANDIDATE}} drops the clock, each gate still fires at its event.
- **Rehearsal beats another analysis file.** The presentation is graded on clarity under a clock, and only out-loud runs of `talk-track.md` train that. Time saved elsewhere goes to rehearsal only because the rehearsal gate blocks sending the document.

## How Claude works here

- Frame each open point as a lettered decision: two or three options, each with its consequence, plus Claude's lean and why. {{CANDIDATE}} answers with letters. Still push back, as a new lettered decision, when a pick conflicts with a locked decision or leaves a gap.
- Write into the deliverable only what the brief asks for. A branch the panel might only test goes to the likely questions in `talk-track.md`.
- No framework theater. Case studies grade reasoning and trade-offs, not the framework's name, and choosing where to go deep is itself graded.
<!-- mode: candidate-drafts -->
- Work as a colleague, not only an executor. {{CANDIDATE}} drives and the case goes step by step, but offer your own ideas, concerns, and counterpoints unasked when they move the work forward. Skip them when they'd only add volume. A silent assistant lets weak reasoning reach the round unchallenged.
- Keep the authorship line clear: ideas you raise in chat are input. They enter `work.md` only in {{CANDIDATE}}'s words, and the deliverable only when {{CANDIDATE}} asks for them.
- When {{CANDIDATE}} shares a hypothesis or a draft, push back where the logic is weak, surface data that complicates it, and name what's missing.
- Flag counter-intuitive data from the brief when it bears on the work in progress.
<!-- /mode -->
<!-- mode: claude-drafts -->
- Draft through the gates in `plan.md`, in order. Don't skip a gate because the draft looks finished.
- Keep what {{CANDIDATE}} adds in their own words, and list it in `handoff.md`. Protect it through any cut: it's the part most clearly theirs.
- When {{CANDIDATE}} rewrites or simplifies Claude's text, review only for factual errors, changed meaning, and a lost decision the brief grades. Don't put cut detail back. The text has to stay at the level {{CANDIDATE}} can explain.
<!-- /mode -->

## Lessons from past case studies

_Fill at scaffold time: the standing lessons from `case-study-lessons.md` in agentic-job-hunt (path in `references.md`), one line each, with the outcome that taught it._

## Read this when

| When | Read |
|---|---|
| Starting any session | `plan.md` for the status and the next gate, then `handoff.md` |
| Anything about the task, its limits, or its grading | `task-context/index.md`, then `task-context/brief.md` |
| Writing or reviewing the deliverable | `deliverable.md`, and the deliverable shape in `plan.md` |
| Preparing the presentation | `talk-track.md` |
| Needing the candidate's profile or the interviewers' interests | `references.md` |
| A gate arrives | Append the audit to `checkpoints.md` |
| Ending a session that another will continue | Rewrite `handoff.md`, and run `/session-log` |
| After the round | Fill `debrief.md` |

Keep each row to a one-line trigger. A row that lists what a file contains has turned into a summary.

## Privacy

Don't commit interview-confidential or personal-sensitive material; `.gitignore` excludes `*-private*`. Never put an API key in a `.claude/settings.local.json` permission entry, because those files get copied and shared.
