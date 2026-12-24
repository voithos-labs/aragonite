# Feature: E2E Perf, The Keystroke Regression Gate

The commit-blocking half of the perf harness. Where `typing-latency.md` _measures_
every shape × size and reports, this gate _fails_ when a curated subset regresses
past its recorded baseline. Turned on only by `PERF_GATE` (`npm run perf:check`, which
builds and previews the app first and measures that); without it every row skips,
loudly rather than silently, since a skipped gate that reads green proves nothing.

Deliberately outside `npm test`: the timing rows are slow, and a single-machine
timing gate belongs at a merge/ship boundary, not on every commit.

## What it gates

Per-keystroke (or, for the structural row, per-edit) **p50** for each gated row, against `src/lib/test/perf/baseline.json`.

- The median is the stable statistic, so it carries the per-row ceilings. A 10MB row's
  p95 is its slowest keystroke of 15, which a single GC pause moves, so it's reported only.
- Each 1MB row's **p95** also stays under one fixed ceiling, `100ms × PERF_RUNNER_SCALE`.
  Of 30 keystrokes it is the second slowest, past the one that opens the undo entry.
- Gated rows are the ones whose cost should be **O(viewport)**: every ≤1MB shape,
  plus each renderable shape's 10MB keystroke. Gating at 10MB is the point: it
  guards the O(viewport) claim against an O(document) regression that would hide
  entirely at 1MB.
- `single-giant-paragraph` is recorded, not gated: its span rebuild is
  O(paragraph length), a genuinely different axis that windowing cannot bound.
- The `-interior-` rows type inside a giant container, where every other row types
  ahead of one. The caret sits at the container's first child, the one child windowing
  guarantees is mounted, at the end whose keystroke still moves the container's opener
  line; what they stand for is any keystroke inside a large container.
- The `-reading` rows type into `many-small-blocks` at 1MB and 10MB with a listener that asks
  where the edited block starts on every edit, the way a plugin following the caret does.
  Each is held to its no-reader twin's baseline, so an answer that reads every top-level
  block reds it. A row whose listener placed no byte fails.
- The `-key-with-5-pins` and `-key-with-200-pins` rows type into `many-small-blocks` at 1MB with
  that many elements held over the blocks on screen (`view.pin`), and each is held to the same
  letters typed with none on the same page, so a pass that lays the page out once a pin reds it.
  A row whose pins don't show fails.
- `flat-prose-10MB-structural` times a top-level Enter at the end of block 0 and the
  Backspace that merges the new block back, each a change to the top-level block list that
  rebuilds the whole windowing model. A typed character never runs that rebuild, so no other
  row sees it. The row gates what that split and merge cost on a 10 MB flat document
  against its own baseline, so a change that makes a structural edit read the whole
  document reds it.

## The budget

`ceiling = (baseline_p50 × 1.1 + 5ms) × PERF_RUNNER_SCALE`

- The 10% factor clears measured same-machine run-to-run spread (~3–4%) while
  still catching a real slowdown.
- The 5ms floor keeps cheap rows from tripping on a few milliseconds of jitter.
- `PERF_RUNNER_SCALE` defaults to 1, the calibration machine and the tight gate.
  Slower environments scale the whole ceiling instead of re-blessing baselines
  per host; CI sets it in the workflow env, which makes the CI gate a net for
  gross regressions rather than a re-tuned one.

## Baseline policy

The baseline is re-blessed **deliberately**, with a changelog note, when a
Chromium / OS / toolchain bump genuinely moves the floor. Never to silence a
regression. A row that regressed is a bug until proven to be a moved floor.

## What this gate cannot see

A regression in one slow keystroke, a full re-render on the first edit for instance,
barely moves a 30-sample median and is the one sample the p95 forgives. That class is
guarded separately, by the block-render-scoping count assertion inside the fast
`npm test` gate.

Work that runs after a keystroke's sample ends (on the browser's `selectionchange`, say)
reaches a sample only when a later one waits behind it. The p95 ceiling catches it when
it reaches two of a row's 30 samples; a count test is what holds such work at zero.

Rows run against a built-and-previewed app, so the numbers are the editor's rather
than the dev server's. A dev run of the same rows reads several times higher on a
large container, most of it Svelte's dev-only bookkeeping.

## What it reports beside the gate

- an edit inside a giant list, quote or table, in source and live mode: a paste of two lines at
  a child's end, or Backspace over a range three lines long, made the way the editor makes it
  today, then the same bytes written through the byte splice a few children lower. Both are
  timed to the frame after the edit lands and printed side by side, so the splice has a today
  figure to match before any gesture moves onto it.
- a splice or a removal that writes nothing fails its row instead of timing as fast as one
  that wrote, and each sample undoes both edits first, so a table's cleared cells are full again
  for the next one.

## Error cases

- a keystroke whose CST commit never lands fails the row when the wait times out
  rather than recording a bogus latency
- a baseline row missing for a gated shape × size fails the row, naming the key,
  rather than passing for nothing or dying on a property read
