# Feature: Replace All keeps the view still

Replace All with a longer string grows every block that holds a match. When the user has scrolled past some of them, the growth above the view must not move what they're looking at, whether the blocks sit flat in the document or inside a container.

## Happy paths

- Scrolled into the middle of a quote, a list, a nested list or a list in a quote whose items all match, Replace All with a string that wraps: the block at the viewport's top stays within 2px of where it was
  - Miss-analysis: the scroll correction was only ever tested flat, where Replace All keeps each top-level block's id; inside a container the re-read gave every rewritten child but the first a new id, so the correction lost the block it held.
- The same in a list long enough to window before the replace: the block at the top stays put
- Flat paragraphs, the same gesture: the block at the top stays put
