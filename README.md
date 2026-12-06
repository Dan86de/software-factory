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

Each command takes `--help`.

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
