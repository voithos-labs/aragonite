# Feature: the carousel's height through writes and resizes

Once settled, the frame holds its height until a write's pictures have loaded, and follows a picture
under its resize handle. Driven on `/test/plugins?seed=carousel&imagePaste=on` in live mode, the
frame's height filmed every frame.

## Happy paths

- A taller picture picked with the `+`, pasted or dropped: the height holds until it loads, then changes once
- The tallest picture deleted: the frame shrinks with that write, no frame late; undo: it grows back, once
- A picture moved by the menu: the height never changes

## User interactions

- A picture dragged larger by its handle: the frame is its height under the pointer, up to 3:2; dragged back, the frame shrinks with it; undo restores the first height
- A picture dragged smaller than the next tallest: the frame is that one's height

## Edge cases

- A picture selected while another loads: its ring and tools stay on it as the frame settles
- Enter on the last picture opens a blank slide: the height holds; text typed in it: 3:2
- A 32 px icon selected: its three tools, its handle and the arrows all stand inside the frame
