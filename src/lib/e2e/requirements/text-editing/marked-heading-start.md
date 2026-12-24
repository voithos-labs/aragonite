# Feature: Enter and a line-led paste at a marked heading's start

In live mode the markers that open a heading's text are hidden, so Home on `# **Bold** title` puts the caret past the `**`, at the first letter. A cut there has nothing on screen before it, so it's a cut at the text's start: Enter moves the whole heading down, `#` and all, as it does on `# Plain title`. Source mode shows the markers, so a caret between `**` and `B` cuts there.

## Happy paths

- `# **Bold** title`, ``## `code` title``, `## [link](u) title`, `# *it* title`, `# \*esc title` (the escape's `\` hides too), live, End then Home then Enter: a blank line above, the heading below with its markers, and `x` typed next lands at the heading's text start, outside the run (`\n# x**Bold** title`)
- The same with Shift+Enter, which a heading takes as Enter
- A setext title, `**Bold** title` over `---`: Home then Enter moves the title and its underline down whole

## Edge cases

- Pasting a line ending alone at that caret moves the heading down as Enter does
- Pasting `\npara one` there gives `\n# para one**Bold** title`, the bytes Enter and then typing `para one` give
- Pasting `para one\n\npara two` there stays `# **para one**\n\n**para twoBold** title`: the first pasted block takes the heading, as on a plain heading (`paste-heading-head.md`), and pasted text at a line start takes the run after it, as a typed letter does (`docs/design/live-mode.md` § 4.2)

## User interactions

- One Ctrl+Z after Enter, Shift+Enter or either paste gives the document back

## Miss-analysis

- Every heading-start row used a plain heading, whose text start is a caret stop, so none put a hidden marker between the `#` and the caret Home leaves; the cut kept `# ` above, which a blur then cleared in a second undo step.
- The marked rows all used runs that wrap their text; an escape hides its `\` without wrapping anything, so no row put Home's caret past one, and Enter there still lost the `#`.
