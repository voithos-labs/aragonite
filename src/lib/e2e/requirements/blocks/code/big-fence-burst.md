# Feature: colours in a big fence while typing

A fence of 2,000 highlighted lines, too big to work its colours out within half a frame. A key typed in a burst there draws the colours the block had, moved with the edit; the exact colours land when the burst ends. Any other write colours exactly at once.

## A burst

- `/*` typed at line 1: the next line keeps its keyword colours while the burst is open
- `/*` typed at line 1, then the burst ends: the next line is drawn as a comment

## Writes outside a burst

- a paste of `/*` at line 1 draws the next line as a comment at once
- an undo of a typed `/*` draws the next line without the comment at once

## What ends the burst

- a burst that ends once focus has moved to the paragraph after the fence: the exact colours land
- a burst that ends while a composition is open lands once the composition commits and its own burst ends
