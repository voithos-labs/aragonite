# Feature: a carousel's picture that can't be shown

A picture that fails to load, is refused for its address, or waits on a placeholder policy is the
whole frame, its message in the middle. Driven on `/test/plugins?seed=carousel` in live mode, with
five pictures whose files don't exist, the first right under the opening line.

## Happy paths

- Each of the five, on a wide page and at phone width: as large as its frame, no border or box of its own, its message centred, its alt still the caption
- The same under a host's own style for a broken picture (a bordered 240 by 150 box, its message under an icon)
- A refused address, and a picture held back by a placeholder policy: the same

## Edge cases

- Two broken pictures in one slide: both messages show in the frame, side by side
- A broken picture with a line of text under it: the text shows in the frame

## Miss-analysis

- Every carousel row used pictures that load, so the core's dashed box inside the frame was never looked at
