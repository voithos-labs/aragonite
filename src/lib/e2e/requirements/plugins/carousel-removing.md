# Feature: a picture taken out of a carousel

A slide that is only a picture goes when its picture does, so no blank frame or dot is left. Driven
on `/test/plugins?seed=carousel` in live mode, three pictures and then one, the picture clicked first.

## Happy paths

- Backspace, Delete, Mod+X, the bin in the picture's tools and a soft keyboard's delete, on the first, the middle and the last picture: its slide and its dot go; one undo brings the slide back in its place, shown
- After each but Mod+X, the next picture is selected, or the one before when the last went
- After Mod+X the caret stands beside that picture, and Mod+V puts the cut picture back as it was
- Each of them on the only picture: the caret goes to the title's end and the box shows its empty line; one undo brings the picture back

## Edge cases

- A picture with words beside it: the words stay, and so does the slide
- A linked picture (`[![a](b)](c)`) cut, then pasted: its slide is back as it was
- A space typed over a picture: the slide stays, holding the space, so the next letter doesn't replace the next picture
- A picture deleted by Backspace after Escape and the End key: its slide goes too, on the press after the one that selects it
- A composition started over a picture: the slide stays while composing, and the text lands in it; abandoned, the slide stays, blank, and one undo brings the picture back
- In source mode a picture's line emptied by Backspace stays as a blank line

## Miss-analysis

- Every slide was a bare picture, so the carousel not taking a linked one as a picture went unseen: a pasted one joined the next slide's line
- The rows that deleted a picture checked the caret's slide and counted the blank slide's dot as right, so the blank frame was the contract
