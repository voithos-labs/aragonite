# Feature: a write the person didn't make leaves their focus where it is

A peer's write (`applyChanges`) or a host's draft committed with no caret can land in an editor the person has left with something still selected in it. The page is `/test/collab`: the selection is held in editor A while the focus is somewhere else, and the write lands in A.

Miss-analysis: every row over a kept selection had the focus inside the editor the write landed in, so none asked where the focus went when it was not. The range was put back through the ordinary caret landing, which takes the focus, and the person's next keys replaced it.

## Happy paths

- A range across two paragraphs is held in A, the person clicks into B and types while A hears each key: every letter lands in B at the caret, and A's text changes by those letters alone

## Edge cases

- The focus in editor B, in a field outside both, on the page itself, or in A's own find field: a peer's write leaves it there, with B's or the field's caret where it was
- Held forwards, held backwards, a divider held whole: A still holds the same text after the write, painted, from the same end
- A picture selected in A and a letter written before it in its own paragraph: the focus stays where it was
- A host's draft with no caret, instead of a peer's write: the same
- A peer deletes all of what A holds: nothing is selected in A, and the focus stays
- A peer deletes one end of what A holds, writes twice in one task, or adds a numbered item above it: what is left stays held, and the focus stays
- `load` while A holds a range: the focus stays
- A peer's write with a `load` right behind it: nothing is selected in the new document. Miss-analysis: every row let the write's landing finish before the next thing happened

## User interactions

- Coming back by Tab from the field before A, then typing: the letter replaces the held text, as it does with no write in between
- Coming back by Tab after a peer deleted all the held text: no empty range is left behind, so the first arrow moves the caret
- Coming back by a click: the caret goes where the click fell and the range is gone, as it is with no write in between

## Controls

- The focus inside A: a peer's write keeps the range, the focus stays in A, and the next letter replaces the range
- A draft that names its caret, committed with the focus outside: the caret goes there and takes the focus, also when a draft that names none lands right behind it
- A caret alone, or a range inside one paragraph, in A with the focus in B: the focus stays in B
