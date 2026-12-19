# Feature: live-mode pending marks (a collapsed-caret toggle with no bytes)

Source mode and the preview modes paint the delimiter a `Mod+B` at a collapsed caret inserts, so
the user can see the empty `**|**` they made and the second keypress that removes it. Live paints
nothing, so the same pair is invisible garbage the moment the user walks away from it. In live
the chord therefore writes no bytes: it holds a mark pending, and the first insertion after it,
whichever way it arrives (a keystroke, a soft keyboard, an IME commit, a paste), carries that mark
into the bytes as one commit. The mark is resolved against the constructs the caret sits inside,
so a kind they lack wraps the insertion and a kind they carry escapes it. With the caret between a
shown empty pair of its own delimiters, the chord takes the pair instead, as the other modes do
(`presentation-live-emptied-run.md`). Driven on `/test/editor` via `?presentationMode=live` with real chords,
real keystrokes, real clicks, a real CDP composition, a real paste and text inserted with no key
behind it; each scenario checks the source, plus the rendered element where "renders bold" is the
claim.

Miss-analysis (undo granularity): the suite pinned one entry per commit only for structural
operations, which break the keystroke batch through the commit sequence. A format toggle shares
`updateBlockContent` with typing, so it merged into the surrounding burst and nothing
contradicted it; the row below is what would have.

## Happy paths

- `Mod+B` at a collapsed caret then a keystroke: the byte lands wrapped, `**X**` in the source,
  and the character renders inside a `strong` element
- `Mod+B` then `Mod+I` then a keystroke: both marks ride the one insertion, `***X***`
- a mark pended inside existing bold removes it: the byte escapes the construct, by splitting it
  closed and reopened where that parses back correctly and by stepping outside it where it does
  not

- `Mod+Shift+X` then a keystroke writes `~~X~~`, and `Mod+E` then a keystroke writes a backtick
  pair: the two marks whose delimiters no earlier scenario ever wrote
- two marks nest outermost first whatever order the chords arrived in: `Mod+B` then `Mod+E` and
  `Mod+E` then `Mod+B` both write ``**`X`**``, never a code span with literal stars inside it
- a mark pended inside a struck phrase removes it exactly as bold's does, by splitting it closed
  and reopened
- the insertion that spends a mark is its own undo entry: one `Mod+Z` after a burst plus a
  toggle plus a keystroke returns the burst's text, not the empty block

- un-bolding at the space inside a bold phrase brings no delimiter on screen: the split
  `**hello**X** world**` reads right but renders literal stars (a closing run before a space is
  not left-flanking), so the resolver re-parses its own candidate and steps outside instead, and
  the user sees one plain character and a phrase still entirely bold
- where a removal steps outside, it uses the construct edge nearer the caret (ties go to the
  leading edge). The policy is deliberate: the byte has to leave the construct, and leaving by
  the nearer edge is the smaller jump from where the user was typing

- a mark pending beside an atomic inline widget writes the wrapped byte on the side the caret
  is on and leaves the widget whole: the byte goes through the block's write like any other, which
  spends the mark, and the rewrite is checked against the render path, so a splice that would
  change painted text is declined
  - Miss-analysis: these two rows opened the live URL and never checked the mode took. Source
    mode writes the same bytes here, so they'd have passed with live mode off. Every way a spec
    picks a mode checks it took: the URL `EditorPage.goto` loads, `EditorPage.setPresentationMode`,
    and `clickModeToggle` for the header toggles.

## Edge cases

- `Mod+B` then click away: the source is byte-identical to before the chord, since the empty pair
  the other modes create is exactly what live must never write
- the mark is spent by one insertion: the second keystroke extends the construct the first one
  made, since the character before it is in that construct, rather than wrapping a second pair of
  its own
- an arrow step clears the mark: the caret moved, so the promise no longer applies to it
- a click clears the mark, the same way it ends every caret memory record
- a host `setSelection` clears the mark as a click does: the next keystroke types plain where
  the host put the caret
  - Miss-analysis: every clearing scenario was a key or a click, so the restore shared by
    `setSelection` and every other programmatic placement never met a pending mark

- a mark Markdown cannot express at this caret writes nothing: where no candidate parses back to
  what was asked, whether an escape that would have to cut a link open or a wrap whose delimiters
  would merge with the run beside them, the byte types plain rather than showing a delimiter.
  § 1's "markers are never visible" outranks the toggle taking effect
- a mark applied inside a URL declines the same way: an autolink is one childless span, so a
  wrap inside it destroys the link and paints the angle brackets it was hiding. The byte types
  plain, the same bytes plain typing would write, and marking on either side of the URL still
  works

## Other ways in

- a composition committed after `Mod+B` lands wrapped, exactly as a keystroke would: the composed
  run is the insertion the mark was pending for
- a paste after `Mod+B` lands wrapped, `plain**abc**`, and so does a letter that arrives with no
  key behind it, the way a soft keyboard sends one. Miss-analysis: every scenario typed a key or
  composed, the two routes that read the mark themselves, so nobody saw a paste or a soft keyboard
  write plain

## User interactions

- Real chords, keystrokes, clicks, a real CDP composition and a real paste only: the mark is set
  where commands run and spent by the block's write, which every insertion goes through, and a
  programmatic write would skip the event that gets there
- The mark state is editor-internal and never asserted directly; every scenario reads the
  bytes it produced

## Error cases

- zero `[invariant:…]` console fires across every scenario (automatic via the shared e2e
  fixture)
