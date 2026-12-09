# Feature: Image drag-to-resize and keyboard resize

## Happy paths

- One handle only: an accent pill on the right edge (a drag sets the width and nothing else, so
  a corner handle would be the same gesture twice)
- Pointer drag on right handle resizes widget visually during drag
- Pointer-up commits |N into source (single undo entry)
- Back-to-back drags on the same handle both commit: the handle looks the widget element up on demand, so the second drag measures a live node rather than the one the first commit detached
- The right handle sits at the image's right edge, not the editor's: its center tracks the image box within a few pixels
- Shift+ArrowRight on selected widget keyboard-resizes wider
- Shift+ArrowLeft on selected widget keyboard-resizes narrower

## Edge cases

- Click-and-release on handle without movement does nothing (no undo entry)
- Drag near 25/50/75/100% snaps to those percentages (snap math unit-covered in `image-resize.test.ts`)
- Shift+Arrow steps from the width the picture shows, as a drag does: an unsized 200 px picture
  grows to `|220` and shrinks to `|180`, an unsized 600 px one shrinks to `|580`, and a sized
  picture wider than the column shrinks from the column's width
- A picture with no layout takes Shift+Arrow and writes nothing, as a drag on it does
- A zoomed crop steps from its frame, not the wider picture panned inside it:
  `|300x200@10,10,2`, Shift+ArrowRight, writes `|320x213@10,10,2`
- A drag of a `|WxH` box keeps its shape, as its preview showed: `|400x100`, dragged 50 px narrower,
  writes `|350x88`. Shift+Arrow scales the box the same way, and a cropped frame does too
  - Miss-analysis: every keyboard row started from `|400`, where the written width and the one on
    screen agree, and the drag and the keyboard each built their own fields, so no row compared
    the height the two wrote for one box.
- Keyboard resize shares the drag path's limits: Shift+ArrowRight caps at the editor content width, Shift+ArrowLeft holds at the keyboard minimum (unit-covered in `image-widget-editing.test.ts` and `image-resize.test.ts`: the key steps from the width shown, which the column holds under that cap in this harness, so no e2e row can reach it)
- Broken image (load failed) shows the popover for URL editing but hides the resize handles; they come back if the URL is corrected and the image loads

## Miss-analysis

- Back-to-back drags: every drag scenario committed exactly one drag, so nothing ever re-measured a handle after a commit rebuilt the inline DOM. The general case is a gesture whose second use crosses a re-render, so the repeat is what needs pinning, not the first one.
- Handle position: the handle scenarios drove whatever handle they found and checked committed bytes only, never geometry, so a widget spanning the full editor width could leave the handle at the editor's edge with every byte check still green.
