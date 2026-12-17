---
name: session-log
description: Log the current session's questions, answers, and decisions into a topic log that later sessions read as context, and point CLAUDE.md at it. Use when {{CANDIDATE}} says to log the session, log this, or save the discussion for later sessions, and before a session that another will continue ends.
---

Claude generated.

# Log a session for later agents

The log's reader is a later agent that needs what this session established without rereading the transcript. {{CANDIDATE}} won't read it. Write for that reader.

## What goes in

- Every question {{CANDIDATE}} asked and the answer given, condensed, not verbatim. Group by topic, not by conversation order, so an agent can find an answer by subject.
- A mark on each claim: **[brief]** stated in the brief, **[derived]** calculated from brief numbers and checked, **[inference]** reasoning, not fact. An inference logged without a mark becomes a "fact" in the next session, and `CLAUDE.md` forbids invented numbers.
- Decisions made in the session, with the reason {{CANDIDATE}} gave. Note when {{CANDIDATE}} picked against Claude's lean.
- Derived numbers, with the calculation.
- Open questions the session surfaced, especially ones for {{COMPANY}}.
- Files created or changed that a later session needs to know about.
- **How the session worked:** what the next agent should repeat, such as the question format {{CANDIDATE}} found easy to answer.

Leave out back-and-forth that changed nothing. Point to `plan.md` for locked decisions instead of restating them: `plan.md` holds the current decisions, the logs hold the reasoning and the rejected options, and git holds superseded text.

## Authorship

Line 1 is the authorship marker, as for every file here. Open the body with a note that the answers are Claude's input, not {{CANDIDATE}}'s reasoning, so they never reach `work.md` or the deliverable as the candidate's thinking.

## Where it goes

- Logs live in `logs/`, named by subject, not date: `logs/<topic>-log.md`.
- Extend the existing log when the topic and the phase both match, so a subject has one log.
- Start a new log when the phase changes, for example from diagnosis to metrics, even on the same topic. A log extended across every phase grows past what a later agent reads.
- When a later decision overturns part of a log, add a "Superseded in part" block under its header that names what changed and where the current version lives.

## Make the project aware

Add a row to the "Read this when" table in `CLAUDE.md` saying when an agent reads the log. Keep the trigger to one line. If the log extends an existing one, keep that row as it is. Don't put the log's content in `CLAUDE.md`.

Finish by telling {{CANDIDATE}} the file path and the row added. Don't commit unless asked.
