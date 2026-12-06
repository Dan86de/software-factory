# The /split command

A user branches the current Pi conversation into a new Pi in a new Herdr pane, from any message, and both conversations keep going on their own.

## Entry points

- `/split [right|down] ["title"] [first message]` typed in Pi running in a Herdr pane.
- `/split --help`.

## Steps

Preconditions: one Pi pane open in the lab.

- **Read the guide.** Run `/split --help`.
  It starts with `/split - branch this conversation into a new pi in a new Herdr pane`, then the usage `/split [right|down] ["title"] [first message]` and `/split --help`.
- **Have a conversation to split.** Send `Reply with the single word ready.`
  The answer is `ready`.
- **Pick where to split.** Run `/split`.
  A picker opens: `Split from…  The split gets everything up to and including the selected entry. Enter: split here · Esc: cancel`, above a `Session Tree` with `› • assistant: ready` selected.
- **Split.** Press `enter`.
  A new pane opens to the right, under a terminal address such as `t3`, running Pi.
  It shows the conversation up to `ready`, then `⑂ Split conversation from session …` and `The original conversation keeps running in another pane.`
  The first pane prints `Split opened beside this pane (session …).`
- **The split answers on its own.** In the new pane, send `Reply with the single word split.`
  The new pane answers `split`, and the first pane's conversation still ends at `Split opened beside this pane`.

## Gotchas

- `/split` needs a conversation: in a fresh Pi there is nothing to pick.
- The new pane is narrow, so its notice wraps over several lines.
