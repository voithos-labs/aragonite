# Feature: Replace All leaves the scroll height a fresh load has

Replace All rewrites blocks below the view that aren't mounted, and each keeps its id. The height table must not keep the height it had for the old text, or the scrollbar reads short until each block scrolls into view.

## Happy paths

- A list of 300 items, every item matching, Replace All with a string that wraps: the editor's scroll height is within 2% of a fresh load of the result
  - Miss-analysis: the height rows kept a surviving id's height and never changed the block's bytes while it was unmounted, and no Replace All row read the scroll height.
- 300 flat paragraphs, the same gesture: the same
- A list of 300 items nested in one item, the same gesture: the same
