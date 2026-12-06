# factory-lab

A user, or an agent, checks a product in a private Herdr lab from a shell, gets a verdict and an exit code, and finds the evidence in the project.

## Entry points

- `factory-lab` in any shell Pi starts with this package installed.
- `bin/factory-lab` in this repository.
- Its commands: `verify`, `doctor`, `list`, `stop`, `--help`.

## Steps

Preconditions: the lab's shell pane, `P1`, in the copy of this repository.

- **Read the help.** Run `bin/factory-lab --help`.
  It starts with `factory-lab - check a product in a private Herdr lab and keep the evidence`, then `Usage:` listing `verify`, `doctor`, `list` and `stop`.
- **Check what a run needs.** Run `bin/factory-lab doctor`.
  Every line starts with `✓`: `system`, `herdr-core`, `Herdr app`, `pi`, `model: … is available`, `project`, `evidence ignored: .scratch/ is ignored by git`, and `lab lab-<id>: running for pid <n>` for the run's own lab.
  The last line is `Ready.`
- **Check one lab.** Run `bin/factory-lab list`, then `bin/factory-lab doctor <the lab-… it listed>`.
  `list` prints one line, `lab-<id>  <run>  <project>  pid <n>`.
  The doctor prints `✓` lines for `run`, `owner`, `core`, `window` and `build: the copy matches the project's tracked files`, then `Ready.`
- **Refuse a file that is not a feature.** Run `bin/factory-lab verify README.md; echo "exit $?"`.
  It prints `factory-lab: README.md has no "## Steps" section` and `exit 2`, and opens no lab.
- **Verify something.** Run `bin/factory-lab verify --behind --check 'Run ls in P1; README.md is listed'; echo "exit $?"`.
  Progress lines start with `·`, including `· lab lab-<id> is open; run <run> checks 1 thing`.
  Within five minutes it prints `Done`, `1. Run ls in P1; README.md is listed: pass`, `Evidence: …/.scratch/verify/<run>/evidence.md`, `Teardown: window closed, core stopped, scratch copy deleted`, and `exit 0`.

## Behind it

A verify run leaves a folder and nothing running.
`ls .scratch/verify/<the run it printed>` lists `evidence.md`, `shot-1.png` and `transcript.log`.
`bin/factory-lab list` lists only the run's own lab again.

## Gotchas

- In a terminal the output is text; piped, it is JSON.
- The run's own lab shows up in the doctor and in `list`: it is the lab doing the checking.
- A nested verify run opens a second Herdr Lab window and costs tokens: allow up to five minutes.
