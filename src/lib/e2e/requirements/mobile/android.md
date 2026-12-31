# Feature: the editor under a real Android touch screen and keyboard

The rows in `scripts/mobile/android-rows.mjs`, which `.github/workflows/mobile-input.yml` runs on
an Android emulator with Chrome and Gboard. Every tap, swipe and key is a touch on the device;
the page connection only seeds the document and reads the result. Each bullet's name before the
colon is the row's key, and `mobile-rows-lockstep.test.ts` holds the two lists to each other.

If the page hears nothing from a tap on Gboard (no keydown, no beforeinput), the tap never got
there, so the row taps it once more and its summary line says so. A second one in the same run
fails the row as the device's.

## Keyboard

- types a word through Gboard: a tap puts the caret at the end of a paragraph, and tapping
  Gboard's own keys types `hello` there. Every keydown is a trusted keyCode 229 with key
  `Unidentified`, and the same word sent by `adb shell input text` (named keys) is told apart.
- Gboard's Enter inside a heading splits it with no backslash: with the caret inside
  `# heading words`, Gboard's Enter key leaves `# heading` over ` words`, as the Enter key does.
  The row reports the events Gboard sent, which say whether a soft keyboard's line break reaches
  a heading on Android at all.

## Touch selection

- a swipe after a tap keeps the caret: after a tap, a swipe up that starts on the next
  paragraph's text scrolls, and the caret stays where the tap put it, collapsed.
  - Miss-analysis: no test exercised touch at all, because nothing read `pointerType`.
- a swipe keeps a range across blocks: a swipe that starts on a paragraph below a range across
  the first two scrolls and leaves the range exactly as it was, as Android does with its own
  selection.
- a tap clears a range across blocks: a tap on a paragraph below the range puts a collapsed caret
  there. Both gestures land clear of the range's formatting toolbar, which takes a tap as a
  command.
- a long press makes the editor's range: a long press on the first word turns the word Chrome
  picked into the editor's own range. The editor paints it, no native range stands under it, the
  editor draws its two handles, and its toolbar is the only menu: neither Chrome's floating menu
  nor the editor's clipboard menu shows (the screenshot shows no browser handles).
- a long press beside a range across blocks ends it: a long press on a word below a range across
  the first two leaves that word as the editor's range, painted in its own block alone, with the
  same handles and menu.
  - Miss-analysis: no row long-pressed; the #806 rows only swiped and tapped.
- the toolbar's cut takes the long-pressed word: after that long press, the toolbar's Cut cuts the
  word, and the first two blocks keep their text.
- the toolbar's paste puts a copied word in place of another: the toolbar's Copy on a long-pressed
  word, then its Paste on another long-pressed word, puts the first word where the second was.
  Chrome asks once before the page reads the clipboard; the row taps Allow, and the first Paste
  still lands. Android's clipboard chip, which a copy brings up at the bottom left, takes the
  first touch near it, so the second word sits well above it.
  - Miss-analysis: no phone row tapped Paste, and the desktop rows run with the clipboard
    permission already granted, so nothing met Chrome's prompt.
- the toolbar's cut and paste keep every version of a plugin's wrap: on the `versions` page in live
  mode, the toolbar's Cut on a range over a wrap and into the next block, then its Paste over a
  long-pressed word, brings the wrap back with its hidden versions. The clipboard holds the words
  shown and nothing else, byte for byte, line breaks included.
- a swipe steps a carousel, and a swipe up from its picture scrolls the page: on the page with
  plugins, a swipe left over a carousel's picture lands square on the second one, its alt text as the
  caption, with the page still; a swipe up from that picture scrolls the page and the strip stays.
  - Miss-analysis: touch over the strip ran only in emulation, which tapped a dot and never swiped.
- the end handle drags a long-pressed word into the next block: a swipe from the editor's end
  handle on the first word into the next block grows the range there. The page hears the swipe's
  press, so the finger landed on the editor's handle, and no native range stands beside the
  painted one.
- a long press in a table cell makes the editor's range: the word Chrome picked in the cell becomes
  the editor's own range at the cell's path, painted with the editor's two handles and no native
  range under it, and the toolbar is the only menu. The long press's `contextmenu` opens no cell
  menu, and Chrome draws no menu of its own.
  - Miss-analysis: the takeover row ran in a paragraph only, and the cell row pinned the old
    behaviour, so a cell's word lost the handles a finger grows it into a rectangle with.
- a long press on a callout's title takes the word pressed: a long press on `words` in
  `:::tip Title words`, the caret elsewhere, selects that word (bytes 13 to 18 of the title row)
  and leaves the bytes alone. The row shows its `:::tip` only once the press ends, so the title
  stays under the finger.
  - Miss-analysis: no phone row pressed a block whose own text moves when it takes the caret.
- the cell menu button deletes a row: a tap in a table cell shows the cell menu's button at that
  cell; tapping it opens the cell menu, and its Delete row takes the row. It's a finger's only
  way to the row and column actions.
  - Miss-analysis: the row's table held one body row, which a table always keeps, so Delete row
    was disabled and a working menu read as a broken one; the Playwright row used two body rows.
- the end handle joins a tall outline a line past its edge: on the page with plugins, the end
  handle of a long-pressed word dragged a little more than a line into a table of contents below
  it (far short of its middle) takes the outline into the range.
  - Miss-analysis: the join rule was tested with a mouse on short blocks only, where its middle is
    a line away; on a phone an outline is most of the screen.
- Backspace over a long-pressed last paragraph leaves a caret under the code block: a long press
  on a one-word last paragraph, tight under a code block, makes it the editor's range. Gboard's
  Backspace empties it and leaves the gap caret under the code block with the keyboard still up,
  and the next Gboard letter opens a paragraph there holding it.
  - Miss-analysis: the caret once went into the code block's closing fence, and only a finger's
    range empties that paragraph whole; the gap caret's focus sits on a hidden proxy jsdom can't
    show, so no unit row could tell whether the keyboard stays.

## Keyboard over a long-pressed word

Each row taps a caret first, so Gboard is up, then long-presses a word, which the editor holds as
its own range, and taps one thing on Gboard. The range ends either way.

- Backspace over a long-pressed word removes the word: Gboard's Backspace aims at the word's last
  letter, inside the range, and `alpha beta gamma` becomes `alpha  gamma`.
- a clipboard entry over a long-pressed word replaces the word: after the toolbar's Copy on
  `alpha`, Gboard's strip offers the copied text, and tapping it over a long-pressed `gamma`
  leaves `alpha delta`.
- the strip's word as typed leaves a long-pressed word as it was: over a long-pressed `wrold`,
  tapping the strip's `wrold` makes Gboard delete the space after the word and type it again,
  aiming past the range, and `wrold beta` stays.
- the strip's correction replaces a long-pressed word: tapping `world` makes Gboard delete from
  the word's second letter through the space and type `orld `, aiming past the range, and
  `wrold beta` becomes `world beta`.
  - Miss-analysis: no row tapped Gboard's strip over a range the editor held, and the editor took
    Gboard's delete, aimed past the word, as Backspace over the word, so the word was lost.

## Keyboard over a divider held

A caret in the first paragraph brings Gboard up, a range comes to hold the divider below it, and
Gboard's `q` is tapped. Gboard must stay up, and the letter lands where a typed key's would.

- a letter over a divider a handle reached keeps the keyboard: a long press on `alpha`, then its
  end handle dragged onto the divider, leaves a range ending on a block with no text. Gboard stays
  up, and `q` replaces both, leaving `Q` above `omega`.
  - Miss-analysis: no row held a range whose end has no text, and the editor wrote the page's
    caret into the divider, outside every editable, which takes Gboard down.
- a letter over a divider held whole keeps the keyboard: the divider held whole alone, as a mouse
  drag or an undo leaves it, keeps Gboard up, and `q` takes its place between the two paragraphs.
  - Miss-analysis: the divider probe found the keyboard closing and judged nothing, so no row was
    red; focus on the editor root, which is no editable, takes Gboard down.

## Live mode

Live mode hides formatting marks, so `a **b** c` shows as `a b c`. Each row taps a caret into the
lead line so Gboard is up, taps right after a formatted run's last letter, and presses Gboard's
Delete. When Delete empties a run, its delimiters may stay (`a **** c`) or go (`a  c`), and these
rows don't pick a side: each one prints every step's bytes, what the line shows, the input types
Gboard sent, whether the page could cancel them and the selection they arrived over, one line a
step. A row fails if the caret missed, a press never ran, or the page never heard it.

- Gboard's Delete empties a one-letter bold run: Delete after the `b` of `a **b** c`, then `q`.
- Gboard's Delete twice through a bold word: Delete twice after `bo` in `a **bo** c`, then `q`.
  The one to read first: its log says whether Gboard's Delete arrives as a plain delete
  (`deleteContentBackward`) or as a composition (`insertCompositionText`, then `compositionend`).
- Gboard's Delete empties a code run: Delete after the `b` of ``a `b` c``, then `q`.
- Gboard's Delete held through a sentence with a bold word: Delete held for four seconds from the
  end of `the **bold** word here`. It also fails unless the line ends empty (or gone, if the hold
  ran on into the lead line) with no `*` left. The log shows each repeat's input type and any
  write that left an empty `****`.

## Probes

A probe in `android-rows.mjs`'s `probes` reports what it saw and passes or fails nothing, so it has no bullet here.

"A peer's write waits for a word Gboard is composing" measures how long another editor's writes wait while Gboard composes in the same paragraph. A page loop writes a marked peer change into the first paragraph every 700 ms through `applyChanges`, while the row taps a six-word sentence on Gboard; then the caret is tapped inside a word and rests there for five seconds. It prints each write's wait and when its mark showed in the document, and the longest wait in each phase (a write that never landed reads as unbounded). What it decides: whether the composition hold ends at each word on its own, or an idle composing region needs a release of its own.
