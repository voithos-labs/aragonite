# Feature: a copy from inside a container nested in another

A copy that starts inside a container with head lines (an alert's `[!TIP]` line, a details block's
opener and summary) brings those lines, each under the markers of the containers around it, and
writes the markers of the container both ends sit in nowhere. Fixture: the
`/test/plugins?seed=admonitions` harness, both modes.

## Happy paths

- An alert in a quote, a click on its first body line and a Shift+click into the paragraph below, Mod+C: the alert's head and every body line carry both `>` markers
- A details block in a quote, a click in its summary and a Shift+click in its body, Mod+C: the opener and summary come without the quote's `>`, and the copy reads back as a details block

## Miss-analysis

- The copy's unit rows nested no container with a head inside a marked one, and the range laws'
  documents draw none, so no row read a head line's outer markers; the title row's opening was a
  second route the copy's head rule never ran through.
