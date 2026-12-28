# Feature: a paste inside a box that takes children lands as one

A container type with `takesChildren(pasted)` takes a paste inside it as children when it answers
yes. Driven on `/test/plugins?seed=strip&imagePaste=on`: a `:::strip T` box of two pictures, A and
B, between `before` and `after`. The strip says yes to pictures and to blocks that aren't prose,
and no to plain text. The harness holds the first import until the spec releases it.

## Happy paths

- A picture pasted at A's end lands as a new slide after A
- At A's start: a new slide before A
- At the title's end or start: the first slide
- Two pictures: a slide each, in order
- `![L](l.png)` pasted as text at A's end: a slide
- Ctrl+V, the menu's Paste, `insertMarkdown` and a text dropped from outside each land
  `![L](l.png)` at a text slide's end as a new slide
- The `/` menu's Divider at a slide's end lands as the next slide, not after the box, and the
  caret goes onto it, as at top level
- `insertMarkdown('---', { placement: 'below' })` in a slide: the same

## Edge cases

- (c) Enter at A's end while the picture imports: the picture fills the empty slide Enter made
  (A, N, B)
- (a) `QQQ` typed at the caret meanwhile: `QQQ` joins A, the picture is a new slide after it
- (b) Backspace meanwhile, which selects A: a new slide after A
- A picture pasted on the empty slide Enter made: it fills that slide
- A picture pasted in a box that holds nothing (on its blank slide, at its title's end, or in a box
  with no child at all): it stands a blank line off both of the box's lines. Miss-analysis: every
  row pasted into a box that already had children, so no row saw the landing written flush.
- Plain text pasted at A's end stays in A's line
- With A selected, a picture pasted is a new slide after it, and text pasted replaces it. In a box
  that stacks its children a selected picture is replaced either way, as anywhere
  (`test/plugins/takes-children.svelte.test.ts`). Miss-analysis: the row held the replaced picture
  as right, so nothing asked what a person adding pictures one at a time loses

## User interactions

- The alt text field takes its own paste: the editor leaves the event alone, and the bytes don't
  change

## Error cases

- (d) slide A deleted by the host meanwhile: the paste is refused, nothing lands, and `error` says
  the picture had nowhere to land
- A `> ` quote (a box that leaves `takesChildren` out): a picture at its end joins the line, and
  a block inserted below goes after the whole quote, as before

## Miss-analysis

- No type could say what it holds, so every paste inside a box went into the caret's line: no row
  pasted a picture beside a picture inside one.
- The `below` insert read only the top-level block, so no row inserted a block inside a box.
