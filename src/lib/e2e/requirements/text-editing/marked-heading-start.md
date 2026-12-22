# Feature: Enter at a marked heading's start

In live mode the markers that open a heading's text are hidden, so Home on `# **Bold** title` puts the caret past the `**`, at the first letter. A cut there has nothing on screen before it, so it's a cut at the text's start: Enter moves the whole heading down, `#` and all, as it does on `# Plain title`. Source mode shows the markers, so a caret between `**` and `B` cuts there.

## Happy paths

- `# **Bold** title`, ``## `code` title``, `## [link](u) title`, `# *it* title`, live, End then Home then Enter: a blank line above, the heading below with its markers, and `x` typed next lands at the heading's text start, outside the run (`\n# x**Bold** title`)
- The same with Shift+Enter, which a heading takes as Enter
- A setext title, `**Bold** title` over `---`: Home then Enter moves the title and its underline down whole

## User interactions

- One Ctrl+Z after Enter or Shift+Enter gives the document back

## Miss-analysis

- Every heading-start row used a plain heading, whose text start is a caret stop, so none put a hidden marker between the `#` and the caret Home leaves; the cut kept `# ` above, which a blur then cleared in a second undo step.
