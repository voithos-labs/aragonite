# Feature: a write the person didn't make keeps their selection

A peer's write (`applyChanges`) and a host's draft committed with no caret keep the person's selection where it was, in the text it was on. The pages are `/test/collab` and `/test/editor`.

## Edge cases

- the person holds a range across two paragraphs and a peer writes above it: the next letter typed replaces the same text
- the person holds the same range backwards (from its end) and a peer writes above it: the next letter typed replaces the same text
- the caret is in a table cell and two peer writes land in that cell in one task: the next letter lands where it was going to, after both
- the caret is the gap between two code blocks and a host draft writes a rule above both: the gap stays between the code blocks

Miss-analysis: every caret row asked a collapsed caret through one write; none held a range, a gap or a cell, and none landed two writes before a caret was placed.
