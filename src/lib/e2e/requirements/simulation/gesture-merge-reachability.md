# Feature: Merge gesture reachability (note-taking simulation)

Self-tests that the Backspace-at-start merge gesture the corruption checks use can
actually reach the state it claims. Each drives the gesture on a fixed document and
asserts a real merge or container-exit unwrap happened, so a Backspace that did
nothing can never pass as coverage inside a full session. These run on their own
(no `runSession`): the gesture is driven directly against a controlled fixture.

## Happy paths: merge

- para→para: Backspace at the second block's start merges it into the first, dropping
  a top-level block
- para→heading (absorber): the paragraph is absorbed and the heading stays a heading
- para→list: the paragraph merges into the preceding list, dropping a top-level block
- list M1 under a heading item joins: Backspace at the start of `next` in `- # Plan` / `- next`
  joins it onto the heading (`- # Plannext`) instead of leaving the source unchanged
  (miss-analysis: every merge fixture here had a paragraph to join into, so the gesture never
  reached the heading target a list item's merge also stops at)

## Happy paths: container exit

- list U1: Backspace at the first list item's start unwraps it to a plain paragraph
  while later items stay in the list
- blockquote U2: Backspace at the first line's start lifts it out of the quote

## Happy paths: the first block

- an empty first line: Backspace removes it, so the gesture sees the source change

## Error cases

- Backspace at the start of a first block with text (no predecessor) fails loudly rather than
  recording an unchanged tree as a merge
