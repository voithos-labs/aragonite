# Feature: Plugins Prop, staggered second-editor mount

A second editor can mount _after_ the first has already parsed, carrying a plugin the first
never had (`/test/plugins/staggered`: editor 1 lists the callout value, editor 2 the callout and
memo values, both on a seed holding a `:::callout` and a `%%a memo` line, with editor 2 mounted
on a button click). A plugin's grammar lives in the editor that lists it, so the late mount reads
the memo and the first editor never does. Editor 2's document is read through its own
`window.__test2` handle, because the install check handles one editor only.

## Happy paths

- the late mount reads its own plugin on its first parse: editor 2's `%%a memo` resolves to the `memo/memo` block type
- the shared plugin renders in both editors: `:::callout` resolves to a `callout/callout` container, with child 0 its `directiveOpenerLine` row, in editor 1 _and_ editor 2

## Edge cases

- a later editor's plugin never reaches an earlier one: editor 1, which doesn't list the memo, keeps its `%%a memo` seed as a `paragraph` after editor 2 mounts, its `:::callout` stays `callout/callout`, and no invariant message fires. Miss: none; the row was a page-wide registration's until the harness listed values.

## User interactions

- a button click mounts the second editor after the first has parsed; the tree is read by path (`window.__test.getDocument()` and `window.__test2.getDocument()`), never through chained DOM locators
