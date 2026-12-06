# The same agent from two Pis

Each Pi has its own agents: `/agent stop` ends only an agent "beside this pane", and Herdr lists each agent under the Pi that started it.
Spec behaviour 7: `/agent Notes <job>` starts a one-off agent named `Notes` with that job; it does so in any Pi of the Herdr app, whatever another Pi has started.

## Steps

Preconditions: open two Pi panes beside `P1`; the first is the user's Pi "Main A", the second "Main B".

- **Start a one-off agent from Main A.** In Main A, run `/agent Notes Reply with the single word alpha.`
  Within half a minute Main A prints `notes opened beside this pane as t<a>; it is working on your task.`
  A new pane opens under `t<a>`, running Pi, and answers `alpha`.
- **Start a one-off agent of the same name from Main B.** In Main B, run `/agent Notes Reply with the single word beta.`
  Within half a minute Main B prints a line saying notes opened beside this pane and is working on your task, and it never prints `notes did not start`.
  A new pane opens beside Main B, running Pi, and answers `beta`.

## Gotchas

- An agent's Pi takes a few seconds to draw after its pane opens.
- Main A's notes agent keeps running while Main B starts its own.
