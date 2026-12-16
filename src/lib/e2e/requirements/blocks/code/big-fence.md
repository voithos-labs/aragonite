# Feature: a big code fence

A fence of 2,000 highlighted lines. Its body is drawn as runs of lines, and colour spans are drawn only on the runs near what the editor shows. These rows hold that the colours keep up with every ordinary scroll, and that the run boundaries are invisible to editing.

## Colours keep up with the scroll

- the runs far below the view are drawn plain, the ones in view coloured
- a wheel scroll through the fence: no frame shows a line in view without its colours
- PageDown from the top of the fence to its end: no frame shows a line in view without its colours
- ArrowDown held across several screens: no frame shows a line in view without its colours

## Run boundaries are invisible to editing

- a letter typed at the start of a run's first line lands there
- a letter typed at the end of a run's last line lands there
- a range across a run boundary removed with Backspace takes exactly its lines; Ctrl+Z gives them back

## Colours keep up with a layout that moves without a scroll

- a tall paragraph above the fence deleted, the caret staying in view: the fence comes up into view with its colours. Miss-analysis: every colour row moved the view by scrolling, and no row moved the fence under a still view.
- a host's write of 30 paragraphs above, while a reveal holds the paragraph after a 300-line fence centred, so the fence's last lines fill the view's top half: the fence stays where it was, and no frame shows a line in view without its colours

## The selection survives the colours following the scroll

- a range selected in the fence is the same range after a wheel scroll to the fence's end and back
- a caret sent to the fence's end by Ctrl+End, whose run comes into view plain, takes the next letter there
- Shift+PageDown from inside the fence moves the selection's focus and keeps its anchor
- a drag from the fence's first lines held below the editor autoscrolls, and the selection keeps the press as its anchor

## Composition

- an IME composition at a run boundary commits its text where it was composed
