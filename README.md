# software-factory

Daniel's software factory: [Herdr](https://herdr.dev) as the workspace, [Pi](https://pi.dev) as the harness, and [skills](https://github.com/Dan86de/skills) as the method.

This is one Pi package, installed once and used in every project.
See [docs/architecture.md](docs/architecture.md) for how the parts fit and what comes next.

## Commands

| Command | What it does |
| --- | --- |
| `/lab <what to try>` | Tries something in a private Herdr Lab (its own core, app home, Pi profile and a scratch copy of the project), writes a report, then tears the lab down |
| `/lab stop` | Closes labs this conversation started, and ones left behind |
| `/split [right\|down] ["title"] [first message]` | Branches this conversation into a new Pi in a new Herdr pane |
| `factory-lab verify <feature.md>` | Checks every step of a feature file of the manual in a private lab, from a shell or an agent |
| `factory-lab verify --check "<check>"...` | Checks what you describe, in order |
| `factory-lab doctor [<lab-id>]` | Read-only: is everything a run needs ready, or is that lab up and current |
| `factory-lab list`, `factory-lab stop <lab-id>\|all` | Labs that are open, and stopping ones left behind |

Each takes `--help`.
Pi puts `factory-lab` on the PATH of every shell it starts; elsewhere run `bin/factory-lab`.

A run, from `/lab` or `factory-lab verify`, leaves its evidence in `<project>/.scratch/verify/<run>/`: `evidence.md` with the verdict and one section per check, the screenshots, and `transcript.log`.
`factory-lab verify` exits 0 when every check passed, 1 when one failed, 3 when some could not be driven, and 2 when the lab could not finish.

## Requirements

- macOS, with Herdr.app and herdr-core (`hc` and `herdr-app` on `PATH`)
- Pi 1.8 or newer
- Node 22.19 or newer, and pnpm for development

## Install

```sh
pi install ~/github/software-factory
```

Then `/reload` in Pi.
A local install loads from this folder, so an edit here is live after `/reload`.

## Develop

```sh
pnpm install
pnpm check      # typecheck, then the tests
```

The tests start the real `pi` with only this package loaded.
Repo rules live in [AGENTS.md](AGENTS.md).

## License

MIT
