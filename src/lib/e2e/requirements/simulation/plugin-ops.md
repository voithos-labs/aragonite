# Feature: Plugin-container ops (note-taking simulation)

A loaded-ops session over a mixed document holding a `:::callout` callout and an
open `<details>` collapsible, with prose and a list between them. The gesture
vocabulary drives real edits across both plugin containers while the note
simulation's reference checks (the structured-error and invariant console watcher,
the live-CST round-trip, the nested `BlockListState` audit) run again after every
move. It is the only place the continuous corruption checks drive the plugin API;
the opaque-container and reserved-title-row invariants are otherwise visible only
through the scripted per-feature plugin specs.

The session runs with a standing decoration source installed (`?seed=sim`), so the
reference checks also watch the decoration system re-run on every edit. That source
is view-only, a mark on one fixture word, so it changes no document text, CST, or
undo state; its only job is to keep the decoration system running under the
corruption checks.

## Happy paths

- the standing decoration source is live: once the first per-edit pass runs (at the
  session's first edit), at least one overlay carrying its mark class paints, so a
  decoration source that silently stopped emitting fails the battery instead of
  leaving it green with no coverage
- editing the callout title (its reserved title row) rewrites the container's own
  opener bytes: the container raw is rebuilt from its children, never left stale
- Alt+ArrowUp in a callout body paragraph moves the whole callout one place up with its
  children, and Alt+ArrowDown takes it back to the same bytes
- typing in a callout body paragraph and in a details body paragraph round-trips
  and keeps the document a single container at the root, not a torn tree
- Enter in a callout body splits it into a new body child; Enter in a details
  summary descends into the body without creating a block or moving the root
- collapsing a `<details>` rewrites `<details open>` to `<details>` and unmounts
  the body; expanding restores both; every toggle leaves the tree consistent
- a plugin value's command that writes nothing, chord-count's `Mod+Shift+S` chord,
  runs mid-session and counts the press in `window.__chordCounts` while leaving the
  document and the undo stack byte-identical

## Edge cases

- merge-from-below into a collapsed details refuses the hidden body: the source is
  unchanged and the caret rests on the summary (the collapse-aware merge walk)
- merge-from-below into an open details merges the block below into the last body
  child, the normal deep-leaf merge
- a container edit lands mid-document, never the end-of-document append the
  expectation tracker predicts, so each gesture re-reads the state it actually got
- undo and redo around a callout split, and undo after a cross-container merge,
  each leave the containers uncorrupted

## User interactions

- title-row and body edits use a real pointer click into the target block followed
  by per-character keyboard typing
- the collapse toggle is a real click on the summary's toggle control; the session
  waits for `aria-expanded` to flip before continuing
- the plugin command is a real `Mod+Shift+S` keyboard chord; the session presses it
  and waits for the press count to move before asserting the source and undo stack
  are unchanged
- a cross-container selection is a real click-drag from the callout body, across
  the list and both container boundaries, to the details summary; it is copied,
  the caret repositioned to the trailing paragraph, and pasted
- undo / redo use real cross-platform shortcuts around forced batch boundaries

## Error cases

- no console, page, or structured editor error fires across the whole session,
  including the `[invariant:…]` channel the opaque-container and reserved-title-row
  checks warn on
- the live serializer round-trips the current CST at every checkpoint
- the nested-state audit finds no `BlockListState` out of sync after any container
  edit, collapse, cross-boundary merge, cross-container paste, or undo
