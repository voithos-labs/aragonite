# Feature: the carousel in reading mode

Reading mode writes nothing and has no caret, so a carousel there is a slideshow you step through.
Driven on `/test/plugins?seed=carousel` in reading mode: `Before`, a carousel "Hike, May" of three
pictures, a `:::note`, then `After`.

## Happy paths

- The next arrow and the dots step the strip, as in live mode
- A plain ArrowDown from `Before` moves focus onto each picture in turn, and the strip follows, on a
  page the carousel fits (in a block running past the page's foot an arrow scrolls it first,
  `requirements/presentation/reading-caretless.md`)

## Edge cases

- No caret: the selection reads null after stepping

## User interactions

- A screen reader meets a group named "Hike, May" that calls itself a carousel, and a caption that reads "Picture 1 of 3, The ridge", spoken politely as it changes; in live mode the caption stays quiet
