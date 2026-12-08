# Feature: the event a follow widget's `follow` gets

An `inline()` widget's `follow` gets the event that ran it as its third argument: the click, with
its modifiers and the element it landed on, or the Enter or Space on the widget's tab stop. A host
reads it to open beside on Shift, in a new tab on Ctrl or Cmd, or only for a click on part of its
drawing. The harness is `routes/test/plugins/follow-keys`: an `@home` chip, its name in a span of
its own, with `linkClick: 'plain'` and a toggle back to the modifier click.

## Happy paths

- **Shift-click on the chip's name, live mode:** `follow` gets a click with Shift held, aimed at
  the name
- **Enter on the focused chip, reading mode:** `follow` gets the Enter keydown

## User interactions

- **Ctrl or Cmd-click on the chip, modifier link click, live mode:** `follow` gets a click with
  that key held

## Miss-analysis

- `follow` took no event, and no row asked what a route handed it beyond the data, so a host had
  no Shift-click or click on part of a drawing to read.
