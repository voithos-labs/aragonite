# Feature: the carousel's frame fits its pictures

Every slide has one height: the tallest picture's as drawn, and never more than 3:2 of the frame's
width. A step moves nothing under the carousel, and the height settles once, when every picture has
loaded or failed. Driven on `/test/plugins?seed=carousel` in live mode, with pictures served at the
size their address names.

## Happy paths

- Two small pictures: both slides are the taller one's height, and each picture shows whole
- A large photo, alone or beside a small picture: 3:2
- Wide banners: their own lower height, once shrunk to the frame's width
- At phone width: two small pictures reach 3:2, a wide one stays lower
- A size written on a picture counts as its size, a width alone too; a cropped picture counts as its box, and a linked one as itself
- A cropped picture, zoomed in, reshaped or wider than a phone: it shows the part it shows outside a carousel
- Three, fourteen and forty pictures of one size: one height, every picture mounted, no spacer in the strip
- A step: the note below holds still
- A window made narrower: the frame follows

## Settling

- Two pictures still loading: 3:2 while either is, then one change of height
- A picture's size known a moment before its load, and a class written in the slide between the two:
  still 3:2, and the one change comes with the load
- The last one still loading fails: the frame settles then, on the others
- A large picture still loading: no change at all
- Sizes written on every picture: the right height from the first paint, before any loads
- Scrolled out of a long document and back, its pictures loading again: drawn at its height at once
- Settling above the window: the paragraph being read stays where it was

## Edge cases

- A 32 px icon: the least height, 144 px
- One broken picture: it doesn't count; every picture broken: 3:2
- Text under a picture, or two pictures on one line: 3:2, since they may need the room
- Reading mode: the same height; source mode: no frame, each picture at its own size
- On paper: every slide stays 3:2

## Regressions

- A zoomed crop as tall as the frame had its lower half blank: the row for a cropped picture measured its box and never the picture inside it

## Miss-analysis

- Every settling row let a picture go from no size to loaded in one step, so none saw the frame move in
  between, from inside a size report, which the browser calls a loop error
