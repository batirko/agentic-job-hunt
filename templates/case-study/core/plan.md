Claude generated.

# Plan — {{COMPANY}} case study

## Status

- **State:** waiting for the brief
- **Working mode:** {{MODE}}
- **Time budget:** _set from the brief, or "no clock" if {{CANDIDATE}} drops it_
- **Clock started:** _date and time_
- **Due:** _date and time, and how to submit_
- **Next gate:** _which one, and when or before what_

Update this block whenever a step closes. It's the only place status lives. Tag each decision in this file with who made it and the date, for example "({{CANDIDATE}}, 2026-01-15)", and name what it replaces when it overturns an earlier one.

## Clarifying questions for {{COMPANY}}

agentic-job-hunt drafts these at scaffold time, and {{CANDIDATE}} sends them before deep work starts. A checkbox inside the case repo doesn't get done, so this section records what went out and what came back.

- **Sent:** _date, to whom, how_
- **Asked:** What should the presentation help you decide? _Plus the questions the brief leaves open: audience, format, length, data access, assumptions allowed, how to submit._
- **Answers:** _as they arrive_

<!-- mode: candidate-drafts -->
## Gates

Set the times once the budget is known. At each gate, append an audit to `checkpoints.md`. When the brief sets its own time split per question, follow that split instead of the percentages below, and keep two hard stops: diagnosis ends, and the decision locks. When the brief's time box is short and itself tested, the review runs after the clock as a read, not a rewrite.

Each gate also has an event. If the clock is dropped, the gate fires at its event, so it never loses its trigger. An audit that names a gap doesn't close it: the gate blocks its event until the gap is closed.

| Gate | Time | Event, if no clock | What must be true |
|---|---|---|---|
| Start | | First working session | Brief copied word for word and mapped. Steps below rewritten to match the brief's own questions |
| **Decision lock**, 40% of the budget | | Before any deliverable text | **Diagnosis stops.** Prioritization locked: one or two problems, the persona and the trade-off, the non-goals, and the alternative plans. The 90-second thesis written in `talk-track.md` and said out loud once, timed |
| **Assembly**, 75% | | As soon as the decision locks | **Assembly starts** in `deliverable.md`, whatever the state of the analysis |
| **Review gate**, 90% | | Before any outside review of the deliverable | Promotion check done. `talk-track.md` has timed segments. Then `/review-strategy deliverable.md` and at most one outside review. Fix the top items only |
| **Rehearsal gate** | | Before sending the document | At least two out-loud runs of `talk-track.md` inside the time limit, recorded and graded. The document goes out only after this gate, so a talk that runs long can still cut the document with it |

Diagnosis runs over by default, because every next finding looks useful. It's what the prescription pays for, and the prescription is what the brief grades.

## Steps

Rewrite these at the start gate so each step answers one of the brief's questions, in the brief's order. Keep the done criteria concrete enough to check.

### 1. Ingest
- [ ] Brief in `task-context/brief.md`, word for word, with its source, due time, and format limits
- [ ] `task-context/index.md` lists the questions, constraints, evaluation criteria, and format limits
- [ ] Key data points copied into `CLAUDE.md`
- [ ] Answers to the clarifying questions, if any, reflected in `task-context/index.md`

### 2. Diagnose
- [ ] Problems found, each grounded in evidence from the brief
- [ ] Domain claims held to the depth rule in `CLAUDE.md`
- **Done when:** the decision-lock gate arrives, or the evidence for the top problems stops changing. Whichever comes first

### 3. Prioritize
- [ ] One or two problems chosen, each with one sentence on why
- [ ] Persona named, with who is deprioritized and why
- [ ] Not-doing list, with a reason per item
- [ ] Alternative plans named (below)
- **Done when:** the choice can be read cold in two minutes and defended under push-back

### 4. Prescribe
- [ ] Each solution: what it is in one sentence, the user flow, the problem and goal it serves, edge cases and risks, the alternative considered and dropped, what it needs to ship
- [ ] Metrics: a north star, early signals, a guardrail for every intervention, and what would prove the bet wrong
- [ ] Shipping plan or risks: phases, people per phase, the validation gate between phases, the biggest sequencing risk

### 5. Assemble
- [ ] Summary of conclusions first: diagnosis, chosen problems, lead solution, key metric
- [ ] Every section follows from the one before. Cut any solution that traces to no chosen problem, and any metric that traces to no solution
- [ ] Every question in the brief answered, not just touched
- [ ] Format limits met (pages, length, file type)

### 6. Review
- [ ] Promotion check done (below)
- [ ] `/review-strategy deliverable.md` run, top items fixed
- [ ] At most one outside review, run as "Outside reviews" says
- [ ] Every number traced to the brief or a cited source

### 7. Rehearse
- [ ] `talk-track.md` timed per segment, with must-say and cut-first markers
- [ ] Numbers card in `talk-track.md` filled from the deliverable
- [ ] Each likely question answered out loud once, and the answer transcribed in `talk-track.md`
- [ ] Two recorded out-loud runs inside the time limit, logged in `talk-track.md`
<!-- /mode -->
<!-- mode: claude-drafts -->
## Gates

Claude drafts, and {{CANDIDATE}} owns the result. The gates run in order, and each one blocks the next. They're events, not clock times: drafting takes little time, and making the draft {{CANDIDATE}}'s takes the rest. Spend the time drafting saves on gates 6 to 8, not on more review rounds. At each gate, append an audit to `checkpoints.md`. Rewrite `handoff.md` before the work moves to a new session.

| Gate | What must be true before the next gate |
|---|---|
| 1. Method profile | The profile of how {{CANDIDATE}} reasons and decides (path in `references.md`) read back to {{CANDIDATE}} and confirmed. If there's none, build a short one and confirm it. The draft stands in for their judgment, so it starts from it |
| 2. Framing and decision | Brief copied word for word and mapped. Problems, the choice, what it costs, and the non-goals written in this file. Alternative plans named (below). At most one outside challenger at this stage |
| 3. Draft | Full draft in `deliverable.md`, in the brief's question order, held to the depth rule in `CLAUDE.md`. A guardrail metric for every intervention |
| 4. Red team | One red-team round, run as "Outside reviews" says. Every number it raises is sourced or dropped |
| 5. Resolution pass | Each domain claim cut to the level of what it requires. Each mechanism {{CANDIDATE}} can't defend live is now an open question. Exact citations moved to the backup section |
| 6. Walkthrough and cold quiz | Teaching material fact-checked as hard as the deliverable, because errors enter {{CANDIDATE}}'s head through it. Claude walks {{CANDIDATE}} through the draft, section by section. Then {{CANDIDATE}} answers a quiz out loud, cold, without notes. The quiz reaches the mechanisms, not only the thesis and the structure. Wrong answers are corrected, retested, and listed in `handoff.md` under where {{CANDIDATE}} slipped |
| 7. Rewrite | {{CANDIDATE}} rewrites the text in their own words. Claude reviews the rewrite only for factual errors, changed meaning, and lost decisions the brief grades. Promotion check done (below) |
| 8. Rehearsal gate | Each slip listed in `handoff.md` is a rehearsal item, said correctly out loud. Numbers card filled. Each likely question answered out loud once, and the answer transcribed. At least two out-loud runs of `talk-track.md` inside the time limit, recorded and graded. The document goes out only after this gate |
| 9. Submit | {{CANDIDATE}} sends the document |
| Within 24 hours of the round | A second cold quiz, on the slips and the mechanisms. Recall fades between the walkthrough and the round |
<!-- /mode -->

## Alternative plans

Before the decision locks, name three or four plans a strong PM could defend. Naming them shows the prioritization was a choice. The rejected plans go into the decision sentence and the likely questions.

| Plan | What it gives up | When it wins |
|---|---|---|
| | | |

- **Why the chosen plan holds:**
- **Where it's most exposed:**
- **The plan to switch to, and when:**

## Outside reviews

An outside review is a judge outside this session: another model, a fresh agent, or a persona panel playing the interviewers. Run at most one per stage.

- Give the judge a clean snapshot: no history, attributions, or coined terms. Keep it outside the repo, so it can't become a second deliverable.
- Strip every number the judge invents before anything enters this file. A number from a reviewer playing a role is fiction until it has a source.
- Weight a judge less when it grades its own earlier suggestions.
- Discount style comments on Claude's wording when {{CANDIDATE}} will rewrite the text anyway.
- Log each review's verdict, and what it changed or why it changed nothing.

## Promotion check

List the load-bearing findings from `analysis/` and `work.md`. For each, confirm it appears in `deliverable.md` with the same strength. A finding stated firmly in the analysis and hedged in the deliverable is how a case study loses its best point.

| Finding | Where it lives | In the deliverable? | Same strength? |
|---|---|---|---|
| | | | |

## Deliverable shape

Adapt to the brief. By default:

- A short summary of conclusions first.
- Sections in the brief's own question order.
- Each problem grounded in evidence. The persona named where it shaped a decision.
- An explicit not-doing list.
- Solutions with flow, edge cases, the dropped alternative, and requirements.
- Metrics with a falsifiable test. A phased plan with validation gates.

The deliverable states the plan: its assumptions, one check per phase, and one response per risk. Every other branch goes to the likely questions in `talk-track.md`. To decide where a point goes, ask whether the brief asks for it or the panel would only test it. A case can't fail-proof every branch, and trying buries the decision.
