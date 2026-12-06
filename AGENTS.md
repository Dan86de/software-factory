# software-factory

A Pi package: Herdr is the workspace, Pi is the harness, and the skills in `~/github/skills` are the method.
Read [docs/architecture.md](docs/architecture.md) before changing how agents start, run or report.

## Layout

- `extensions/<name>/index.ts`: one Pi extension per folder, listed in `package.json` under `pi.extensions`.
- `extensions/herdr/`: the one module that runs `hc` and `herdr-app` and finds the Pi to start; not an extension, so it is not in `pi.extensions`.
- `bin/`: commands for shells and agents; Pi puts this folder on the PATH of the shells it starts.
  A command's code lives beside its extension and imports nothing from Pi, so plain Node runs it.
- `agents/`: built-in agent definitions, `agents/<name>/agent.md` for `/agent` and `agents/lab/<name>/agent.md` for the agents only the lab starts.
- `docs/`: architecture and decisions; `docs/manual/` is the feature map the verify skill checks.
- `.agents/skills/verify/`: how to prove a change in the running product.
- `test/`: `node --test` files.

## Rules

- This repo never holds a procedure.
  A procedure is a skill in `~/github/skills`; an agent here runs it.
- Build on Herdr and Pi primitives before writing machinery: `hc` for terminals, waiting and messages, `herdr-app` for what the person sees, Pi events and commands inside the harness.
  The table in docs/architecture.md lists them.
- Agents run as interactive Pi in `hc` terminals, never `pi -p`.
- Never stop, restart or address the person's own Herdr core or window from a test.
  Tests that need Herdr use their own `HC_SESSION`, `HERDR_APP_HOME` and Pi profile, as the lab does.
- Import Pi's own packages (`@earendil-works/*`, `typebox`) as peers; never add them to `dependencies`.

## Checks

`pnpm check` runs the typecheck and the tests, and both must pass before a commit.
The tests start the real `pi`, so they need it on `PATH`.

A change that [docs/manual/](docs/manual/README.md) describes is done only when a verify run's `evidence.md` has no failed check.
The verify skill, `.agents/skills/verify/`, says how to run one.
The manual changes in the same PR as the behaviour it describes.

## Reference sources

`~/dev/pi` and `~/dev/herdr-app` are read-only clones of Pi and Herdr.
Read them for exact APIs; `~/dev/update-factory-tools.sh` updates them.

## Commits and prose

- Never add a `Co-Authored-By` line or any other agent attribution.
- No em dashes anywhere.
- One sentence per line in Markdown files.
