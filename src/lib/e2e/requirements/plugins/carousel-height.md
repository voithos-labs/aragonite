# Feature: the carousel holds the page still

A carousel is one frame tall whatever it holds, so nothing below it moves when it fills, steps or
loads. Driven on `/test/plugins?seed=carousel` in live mode, a `:::note` under the carousel.

## Happy paths

- Three, fourteen and forty pictures: the same box height, every picture mounted, no spacer in the strip
- A step: the note below holds still

## Edge cases

- A picture loading after mount: the box's height and the note below hold still
