---
name: verify
description: Start software-factory's Pi package in a private Herdr lab, drive /lab, /split and factory-lab the way a user does, and record whether each check passed. Use it on your own before calling a change to this repo done, and whenever a change touches what docs/manual/ describes.
---

# verify

Proves a change to software-factory works in the running product: Pi with this package, inside Herdr.
The product is driven only through `factory-lab`, which opens a private Herdr Lab, lets a lab agent type and press keys in it, and writes the evidence.
What to check lives in the feature map, [docs/manual/](../../../docs/manual/README.md); this skill never copies it.

## Start

There is no server to start: `factory-lab verify` starts the product, drives it and stops it in one command.

- Run `factory-lab` from PATH: it is on PATH in every shell Pi starts with this package installed, and elsewhere it is `bin/factory-lab` in the installed package's folder, which `pi list` shows.
  When the tree you changed is that folder, it is the same file, and that is fine: the run still checks the lab's copy of your tree, not the command that started it.
- Never check the product by typing `/lab` or `/split` in your own Pi: only what the lab shows counts.
- Run it from the root of the tree you changed, or of this repository when you check it without a change.
  The lab copies that tree's tracked files as they are, uncommitted changes included, and its Pi loads the copy in place of the installed package (the evidence notes `this project is the Pi package software-factory`).
- The run folder is `.scratch/verify/<run>/` in that tree, where `<run>` is a timestamp and six random characters.
  The command prints it first on stderr: `· lab lab-<id> is open; run <run> checks <n> things`.
  That line is the ready signal: the lab window is up and the lab agent starts.
- Each run is isolated: its own Herdr Lab window, herdr-core, app home and Pi profile (linked to your model logins), and a fresh copy of the tree.
  Never point a check at an instance the run did not start.

A run cannot reach, and refuses:

- the person's own Herdr window, its core and its terminals
- the person's Pi profile, sessions and settings (only logins are shared)
- untracked files: commit or `git add` a new file before a run that needs it
- a web browser, other machines, GitHub, and anything that needs a credential other than the model's

## Doctor

```sh
factory-lab doctor                 # before the first run, and when anything looks off
factory-lab doctor lab-<id>        # one lab, while it runs
```

It is read-only.
In a terminal every line must start with `✓` and the last line must read `Ready.`.
Piped, as from an agent's shell, it prints JSON instead: `"ok": true` at the top, and on every finding.
A `lab` line running for another pid is another run going on at the same time, and does not stop yours; one `left behind` is stopped with `factory-lab stop <lab-id>`.
For one lab it checks that the lab's core and window are up, that its owner process runs, and `build`: that the copy still matches the tree's tracked files.
A `✗ build` means the tree changed after the copy: start a new run.

## Drive

```sh
factory-lab verify docs/manual/<feature>.md [--model provider/id] [--behind]
factory-lab verify --check "<what to do and what you should see>"... [--behind]
```

- One run per feature file: every step under `## Steps` is a check, and so is `## Behind it` when the file has one.
- `--check` runs checks you describe, in order, for anything the manual does not cover yet.
- Always pass `--behind`, so the lab window does not take the person's focus, unless they asked to watch the run.
- The lab agent uses Pi's default model unless `--model` is given.
- Handles the lab agent can use: panes by name (`P1` is the shell the lab opens in the copy; panes it opens are `P2`, `P3`; panes a command opens show up under their terminal address, such as `t3`), slash commands, key names (`enter`, `esc`, `up`, `ctrl+u`), and the text the screens show.
- In the lab's shells, run this tree's command as `bin/factory-lab`: only shells that Pi starts have `factory-lab` on PATH.

Exit codes: 0 done, 1 a check failed, 3 done with checks not driven, 2 the lab could not finish.
stdout is JSON when piped, text in a terminal; progress goes to stderr.

## Proof bar

- Drive the user's real path: type the slash command or the shell command a person would, in a pane of the lab.
- Capture the action and the state it led to: the lab records every action with the screens after it, and the lab agent takes at least one screenshot.
- Read side effects back: where a feature leaves state, its `## Behind it` check reads it with a command in a shell pane, such as the evidence file a run wrote.
- Drive every entry point the feature file lists.
- Fake nothing: the lab runs the real Pi, the real Herdr and real models.

## Evidence

`.scratch/verify/<run>/evidence.md` holds the commit and branch, whether the tree was dirty, the verdict, and one section per check: its verdict, note, what was captured, and every action taken for it with the screens that followed.
Screenshots (`shot-<n>.png`) and `transcript.log` sit beside it.

The lab decides `pass`, `fail` or `not driven` for each check, and the run's verdict: **Done**, **Done, with n not driven**, or **Not done**.
Before calling a change done, read every check's section yourself:

- `fail` because the code is wrong: fix the code and run again.
- `fail` because the change meant it: change the verdict to `manual` in evidence.md with a note saying why, set the verdict line to **Done once the map changes in this PR**, and change the feature file in the same PR.
- `not driven`: the note names what the lab could not reach; the check stays with the person.

## Stop

`factory-lab verify` stops what it started before it exits: the lab window closes, its core stops and the copy is deleted.
The run folder stays.
Its evidence ends with `## Teardown`, which should list `window closed`, `core stopped` and `scratch copy deleted`.
Ctrl+C stops the lab agent and still writes the evidence and stops the lab.
If a run was killed outright, `factory-lab list` shows what was left and `factory-lab stop <lab-id>` stops it; it never stops a lab whose owner process still runs.
Then `factory-lab doctor lab-<id>` says it is not running.
