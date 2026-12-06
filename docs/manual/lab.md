# The /lab command

A user checks something in a private Herdr lab from Pi, in plain words, and gets a verdict and evidence back in the conversation, without their own Herdr or Pi being touched.

## Entry points

- `/lab <what to try>` typed in Pi, optionally with `--behind`.
- `/lab --help` and `/lab -h`.
- `/lab stop`.
- The command list while typing `/lab`.

## Steps

Preconditions: open a Pi pane beside `P1`; it starts with no conversation.

- **See it while typing.** Type `/lab` in the Pi pane without pressing Enter.
  The command list under the input shows `→ lab` with `Check something in a private Herdr` (cut off at the pane's width).
  Press `esc`, then `ctrl+u`: the input is empty again.
- **Read the guide.** Run `/lab --help`.
  The guide starts with `/lab - check something in a private Herdr lab, keep the evidence, clean up`, then `Usage`, `Arguments`, `What happens` and `Examples`.
  No `Lab lab-… is open` line appears: nothing was started.
- **Stop with no lab of its own.** Run `/lab stop`.
  It leaves every lab that another process runs alone, so it names at least the run's own lab: `lab-<id> belongs to another running process (pid <n>); left alone.`
  With no lab open anywhere it prints `No lab is open.` instead.
- **Check something.** Run `/lab run ls in P1 and check README.md is listed`.
  First `Lab lab-<id> is open (Herdr Lab). The lab agent is checking: run ls in P1 and check README.md is listed`, and a footer line `Lab lab-<id>: …` that follows what the lab agent does.
  Within five minutes a card appears: `✓ Lab pass`, then `<run> · run ls in P1 and check README.md is listed`, one line on what was seen, `Evidence: …/.scratch/verify/<run>/evidence.md`, and `Teardown: window closed, core stopped, scratch copy deleted`.

## Behind it

The check leaves its evidence in the project and nothing running.
In a shell pane, `head -3 .scratch/verify/*/evidence.md` prints `# Verify run <run>` and `- Verdict: **Done**` for the run the card named.
`bin/factory-lab list` no longer lists the lab `/lab` opened (the `lab-<id>` its first line named).

## Gotchas

- `/lab` opens a second Herdr Lab window inside a verify run, and its lab agent costs tokens: allow up to five minutes.
- Labs are listed for the whole computer: `/lab stop` and `factory-lab list` see the run's own lab, the one doing the checking, and any other run going on at the same time.
- The card is cut to the pane's width, so the evidence path wraps over several lines.
