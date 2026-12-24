# Feature: One Edit Event per Op, List-Context Operations

Regression guard: every list-context structural op migrated to `commitMultiScope` must fire exactly one `edit` event per user gesture.

## Migrated sites covered

- `indentItem` (Tab on a list item): one edit event
- `unindentItem` via `promoteNestedItem` (Shift+Tab on a nested item): one edit event
- `splitItemAtOffset` (Enter mid-item): one edit event; before the fix it emitted two
- `insertItemAfter` (Enter at end of item): one edit event
- Tab over a range of 3 or 20 items, from the second item to the end of the document: one edit event, every item nested
- Shift+Tab over that same range: one edit event, every item lifted back

Miss-analysis: these rows pinned one item per key, and no row counted the events of a key over a range, which fired one per item it moved.
