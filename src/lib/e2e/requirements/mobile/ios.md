# Feature: the editor under the real iOS keyboard

The rows in `scripts/mobile/ios-rows.mjs`, which `.github/workflows/mobile-input.yml` runs in
Mobile Safari on the iOS Simulator through Appium. Taps are native taps and keys are taps on the
on-screen keyboard. Each bullet's name before the colon is the row's key, and
`mobile-rows-lockstep.test.ts` holds the two lists to each other.

## Keyboard

- types a word through the on-screen keyboard: a tap on a paragraph brings up the keyboard, and
  tapping its keys types `hello` at the caret. Every event is trusted, and the same word sent
  by WebDriver's `sendKeys` (untrusted) is told apart.

## Touch selection

- a long press makes the editor's range: a long press on the first word turns the word Safari
  picked into the editor's own range. The editor paints it, no native range stands under it (so
  Safari draws no handles and shows no menu of its own), the editor draws its two handles, and
  its toolbar is the only menu. Safari writes its word back just after the press ends, and that
  write is adopted, not left standing.
  - Every long-press row holds again, twice at most, when the page heard no press from the hold, no
    release, or a release under 400 ms with no cancel, and logs it as `ios re-hold`. A hold the page
    heard whole stands, whatever it left, and a third miss fails the row as before.
  - Miss-analysis: each row trusted one hold, and a loaded Simulator delivered it as a tap twice
    (a caret, or nothing), which the toolbar row then read as "the toolbar showed no Copy".
  - Miss-analysis: a hold with no release read as one still going, so when the Simulator lost a
    release the row went on with no word taken, and the next row's hold lost its press.
- a long press beside a range across blocks ends it: a long press on a word below a range across
  the first two leaves that word as the editor's range, painted in its own block alone, with the
  same handles and menu. Safari ends a long press with a late `pointerup`, which must not clear
  the word it just selected.
  - Miss-analysis: no row long-pressed, and the tap rule read only the press's end.
- a range across blocks shows only the editor's handles: a range set across the first two blocks
  leaves no native range for Safari to draw its own handles on, and the editor draws two (the
  screenshot shows no Safari handles).
- the end handle drags a long-pressed word into the next block: a drag from the editor's end
  handle on the first word into the next block ends the range there, with no native range left
  beside the painted one.
- a swipe steps a carousel, and a swipe up from its picture scrolls the page: on the page with
  plugins, a swipe left over a carousel's picture lands square on the second one, its alt text as the
  caption, with the page still; a swipe up from that picture scrolls the page and the strip stays.
  - A swipe the page heard as one jump is sent again, twice at most, and a third one fails the row.
  - Miss-analysis: touch over the strip ran only in emulation, which tapped a dot and never swiped.
  - Miss-analysis: the row trusted one swipe, and a stalled Simulator sent all of it as one jump; and
    its swipe carried the strip to about half way, where Safari snaps to either side
- a long press in a table cell makes the editor's range: the word Safari picked in the cell
  becomes the editor's own range at the cell's path, painted with the editor's two handles and no
  native range under it, and the toolbar is the only menu, Safari's callout gone.
  - Miss-analysis: the touch lane ran its cell row on Android only, so nothing saw a cell keep
    Safari's word and callout on iOS.
- the cell menu button deletes a row: a tap in a table cell shows the cell menu's button at that
  cell; tapping it opens the cell menu, and its Delete row takes the row. iOS fires no
  `contextmenu` on a long press, so it's the one touch route to the row and column actions.
  - Miss-analysis: the row's table held one body row, which a table always keeps, so Delete row
    was disabled and a working menu read as a broken one; the Playwright row used two body rows.
- the end handle joins a tall outline a line past its edge: on the page with plugins, the end
  handle of a long-pressed word dragged a little more than a line into a table of contents below
  it (far short of its middle) takes the outline into the range.
- the toolbar's copy fills the pasteboard: after a long press on a word, the toolbar's Copy puts
  the word on the system pasteboard, though no native range stands under it.
  - The row reads the pasteboard with `simctl` on the host for up to 10 s, a read that fails or
    stalls is killed and tried again, a read before the copy stands in for setting it, and the row records what the page wrote, so a red names its
    cause: a page that wrote no `gamma`, no read that answered, or reads that lagged the write.
  - Miss-analysis: nothing ran a pasteboard read that failed or stalled, so one such read through
    Appium ended the row; the row's own verdict only knew reads that answered. Then the move to
    `simctl` retried its reads but kept a seed write, and `simctl pbcopy` hangs inside the Simulator.
- the toolbar's cut and paste keep every version of a plugin's wrap: the Android row of that name,
  with the pasteboard read by `simctl` and Safari's own Paste tapped where it asks.

## Probes

A probe in `ios-rows.mjs`'s `probes` reports what it saw and passes or fails nothing, so it has no bullet here.

"A paste event's types after a cut and a reload" cuts a plugin's wrap, loads the page again and lets Safari's own Paste land in a plain field. What it decides: whether Safari hands a page the editor's clipboard type back after a reload. With it, a cut wrap pasted by a key keeps its versions; without it, the words land alone.
