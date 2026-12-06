# Feature: every element a composition runs in keeps one set of rules

A composition can run in a paragraph, a table cell, a code block, the gap caret between two blocks,
and the hidden element a block focused whole types into. The editor keeps one record of the
composition in progress for all of them (`browser/composition.ts`), which hears every key and input
in the editor, so each host behaves like the others. Each row compares against the same host with
the text typed instead: a composition ends the way typing does, whichever element hosts it. A
plugin's text block has its own rows in `plugins/editable-leaf-plain.md`.

## Happy paths

- A composition the browser drops (no `compositionend`), then Enter, in each host: the composed
  text is saved once, and Enter acts as it does after the same text typed. At the gap caret and on
  a block focused whole, that's a paragraph carrying the text, then an empty one after it with the
  caret in it. Over a block held whole, where the editor's hidden input has focus, the text takes
  the block's place and Enter runs as that text's block's own Enter: in a list item, the next item.
  WebKit and Firefox only, whose IME drops at a key; Chromium's owns a key pressed
  inside it, and `ime-composition.md` holds the drop Chromium makes on its own.
  - Miss-analysis (#775): each host kept its own composing flag and asked about a drop at the
    signals it read, and the gap caret's and the whole-block host's keydown never asked, so no row
    pressed a key there after a drop.
  - Miss-analysis: the hidden input joined the hosts with its Enter spent on purpose, and no row in
    this family held a block whole, so the Enter that typing keeps went missing unseen.

- A composition the browser drops, then another key, at the gap caret and on a block focused
  whole: the composed text becomes a paragraph and the caret goes into it, so the key is spent
  there. A typed letter joins the composed text, as after the same text typed; Backspace and an
  arrow do nothing else, and every block the host sat beside stays. WebKit and Firefox only.
  - Miss-analysis: the only key row after a drop pressed Enter, so a letter, Backspace or an
    arrow on a block focused whole ran its own handler against the index from before the
    composed paragraph went in: the letter landed before it and Backspace deleted the block.

- The key that opens a composition, in each host and over a range across blocks, changes
  nothing: no key handler takes it, so the IME gets it. Chromium and WebKit send that key with
  code 229 and `isComposing: false`, named `Process` on Windows and the letter pressed on macOS,
  and each row sends both names on every engine. The paragraph row puts the caret beside an image,
  where a typed letter is the block's to write.
  - Miss-analysis: every key handler asked `isComposing`, which that key doesn't set, and no row
    sent it, so a letter beside an image and a letter on a block focused whole were written before
    the composition started.

- A real composition over a range that ends at a leaf's end (a table row's end, a paragraph's end
  before a fence, a list item's end before the next item) lands where a key typed over the same
  range does, in both modes: the composed text joins no block the range never reached, and where
  the range emptied a paragraph before a fence, both write on the line it kept. Where the range
  leaves no text of its own (a heading's end before a paragraph, right under a quote's first line,
  before a fence), the text opens its own paragraph. One Ctrl+Z puts back the document and the
  range. Chromium only, whose IME runs over CDP.
  - Miss-analysis: the composition rows over a range were synthetic events in jsdom, which took a
    composition's place to be Delete's, so no row composed through a real IME at a row's end,
    where the text joined the next row's first cell.
  - Miss-analysis: the real rows ended at a table row or held a gap, so none ended at an item's
    end, where the text joined the next item.
  - Miss-analysis: the composition's undo was counted in jsdom, whose IME wrote partway through
    the replace, so a composition that opened a paragraph read as two undo steps there, and no
    real row pressed Ctrl+Z after one.

- A real composition over a block held whole (a rule a mouse drag went across) lands where a key
  typed over it does, in the rule's slot, and one Ctrl+Z puts the rule back held whole. Focus
  rests on the editor's hidden input outside every block, the host the IME types into. The key
  that opens a composition there changes nothing, as in every other host. Chromium only for the
  composition, whose IME runs over CDP.
  - Miss-analysis: the composition rows over a range all held text, where the browser's caret
    sits; a block held whole parked focus on the root, which no IME types into, and wrote nothing.

- Over a range ending on a rule (a mouse drag from `alpha` onto the rule, Ctrl+A twice with the
  rule last), the browser's caret stays in the text the range began in, and a key, a letter with
  no key and a composition all leave the same bytes: `alpq` above `omega`, and `q` alone. Chromium
  only, for the composition.
  - Miss-analysis: no row wrote text over a range ending on a rule, so nothing held these bytes
    when the browser's caret moved out of the rule and into the text the range began in.

## Edge cases

- The composed text appears exactly once in the document after the drop.

## Error cases

- The drop warns under `composition` once.
