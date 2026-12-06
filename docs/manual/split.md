# The /split command

A user branches the current Pi conversation into a new Pi in a new Herdr pane, from any message, and both conversations keep going on their own.

## Entry points

- `/split` typed in Pi running in a Herdr pane, to the right by default.
- `/split down "title" first message`: below, named, and asked something at once.
- `/split --help`.

## Steps

Preconditions: open a Pi pane beside `P1`; it starts with no conversation.

- **Read the guide.** Run `/split --help`.
  It starts with `/split - branch this conversation into a new pi in a new Herdr pane`, then the usage `/split [right|down] ["title"] [first message]` and `/split --help`.
- **Have a conversation to split.** Send `Reply with the single word ready.`
  The answer is `ready`.
- **Pick where to split.** Run `/split`.
  A picker opens: `Split from…  The split gets everything up to and including the selected entry. Enter: split here · Esc: cancel`, above a `Session Tree` with `› • assistant: ready` selected.
- **Split.** Press `enter`.
  A new pane opens to the right, under a terminal address such as `t3`, running Pi.
  It shows the conversation up to `ready`, then a card `⑂ Split conversation` with `from session …` beside it (or on the next line in a narrow pane), and `The original conversation keeps running in another pane.`
  The first pane prints `Split opened beside this pane (session …).`, naming the new split's session.
- **The split answers on its own.** In the new pane, send `Reply with the single word split.`
  The new pane answers `split`, and the first pane's conversation still ends at `Split opened beside this pane`.
- **Split below, with a title and a first message.** In the first Pi pane, run `/split down "Docs" Reply with the single word docs.`, then press `enter` in the picker.
  The first pane prints `Split "Docs" opened below this pane (session …); it is working on your first message.`
  A new pane opens below it, running Pi, and answers `docs` without being asked again.

## Gotchas

- `/split` needs a conversation: in a fresh Pi there is nothing to pick.
- Text a pane printed before a split narrowed it stays cut off at the old width; what it prints after wraps.
  Read cut-off lines from the screenshot or from text printed after the split.
- A card's title and its details are two spaces apart, as in `⑂ Split conversation  from session …`.
- Pi shows one notice at a time: `Split … opened …` is replaced by the next notice, such as the one a second split prints.
