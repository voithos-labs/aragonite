# Editor Performance

The tour:

1. [The one idea](#the-one-idea): why typing cost doesn't grow with document size, and the exceptions this doc refuses to hide.
2. [Scale claims](#scale-claims): what a keystroke and a load cost, qualitatively.
3. [The four axes windowing does not bound](#the-four-axes-windowing-does-not-bound): the exceptions, and what each one costs.
4. [Costs beside the keystroke rows](#costs-beside-the-keystroke-rows): selection coverage, toolbar reads, kind re-derivation, a byte splice inside a big container, and a key in a big code fence.
5. [The numbers and the gate](#the-numbers-and-the-gate): where the exact numbers live, the three commands, what's gated versus report-only, and why a red run on your machine is expected.
6. [Two architectural decisions](#two-architectural-decisions): why containers store their full source, and why windowing is the only lever that matters.

## The one idea

Typing costs the same in a 10KB document and a 10MB one, because the editor only mounts the blocks you can see (`docs/design/virtual-rendering.md`). Nearly every property below follows from that.

There are exceptions, and windowing reaches none of them: loading a document, editing inside one enormous block, and any derivation that walks the CST rather than the mounted set. Every one of them is called out below, with what it costs.

## Scale claims

Qualitative shape here; the exact numbers live in `src/lib/test/perf/baseline.json`, and [The numbers and the gate](#the-numbers-and-the-gate) says which of them are enforced.

- **A keystroke is O(viewport).** Single-digit milliseconds on realistic documents, and it stays bounded into the 10MB range because windowing caps the mounted component set at what's on screen. The four axes in the next section are the exceptions.
- **Load is O(document size).** The reactive tree is materialized up front (`$state`-proxying every node, assigning ids, seeding heights), which is script-bound and linear in node count. Sub-second at realistic sizes, multi-second only at the hundreds-of-thousands-of-blocks extreme. Windowing bounds the mount at load, not this materialization. The only lever is lazy or shallow proxying of the node tree, an architectural change deferred until a workload needs it.

## The four axes windowing does not bound

Four keystroke axes read something other than the mounted set. Their statuses differ: the first is recorded as a reference rather than gated, the second is gated at its own baseline, the third and fourth are measured and reported rather than gated.

### 1. Editing one long paragraph

A single block's span rebuild scales with paragraph length, because windowing windows blocks, not the interior of one block. It's transient: any Enter splits the paragraph into viewport-bounded blocks, so it only surfaces from pasting a multi-MB blob into one block. The lever, if a real workload ever needs it, is intra-block DOM reconciliation of the rebuilt span run. The inline scan itself holds linear across this axis, emphasis-dense shapes included, so the rebuild is the whole term. A code fence already has that lever: its costs are under [Costs beside the keystroke rows](#costs-beside-the-keystroke-rows).

### 2. Typing inside a large container

A container's `raw` (its verbatim source bytes, children included) holds its full outer source, so every keystroke inside the container has to keep that copy honest. The rebuild rewrites the changed child's region alone (`structural-edits.md` § The container `raw` contract), reading one child instead of all of them. The `giant-single-{list,blockquote,table}-interior` rows type inside the container and gate it. What's left on this axis is the tail join, the fourth axis below.

### 3. A live whole-document derivation

A drawing built from the rest of the document (a footnote's number, a table of contents) reads it through `depends`: one answer per top-level block, asked again only of the blocks a write replaced (`plugin-contract.md` § Block views). A key asks one block however long the document is. What still grows with the document is the reader's own pass over the answers when one changes: footnote numbering reads every top-level block's answer, O(top-level count) short strings, once per change, and nothing at all while no `[^label]` widget is mounted. Measured, not gated.

The `rung-bracket-dense-footnotes` report rows type into a bracket-dense document with reference widgets in the viewport, at 100KB and 1MB, beside the same bytes on the plain editor route, where no inline handler is installed. Windowing mounts the same number of widgets at both sizes, so whatever grows between the two sizes comes from the document, not from the widgets.

### 4. A join under a large block

When an edit may have moved a join (where two blocks meet, blank lines or not), the editor asks whether they're still the blocks a reload reads there. That ask parses the block above the join whole, and the block below gets its first line read, or its first two when one line opened nothing (a table opens on two). If a block opens on those lines, it opens there in the full parse too, unless the block above's reading isn't final yet (next paragraph). A big table or a long paragraph right under a heading costs one line a keystroke, and so does one under a paragraph starting with a link or a closed `$$` block; a table flush under a paragraph costs two. `src/lib/test/perf/flush-join-read-cost.test.ts` pins those.

A reading isn't final when more lines could still change it. A lone `$$` hunts for its closing `$$` and turns into a paragraph without one, and a link definition with no title yet takes one from the next lines if a quote opens and closes there. So `$$` over `<div>` reads as two blocks, while `$$` over `<div>` and another `$$` reads as one math block, and cutting after one line gets that wrong. Each opener answers this for a block's own bytes (`readingNotFinal.notFinal` on its registration), checking its first line before it scans the rest, and when the block above a join answers yes, the block below gets parsed whole. A closed `$$` block, a titled definition and `[a](b)` all answer no.

The closing line can also land several blocks below the construct it finishes. Finding it means walking up the body, one first-line check per block, so only a write whose changed lines could close something pays for that. Each opener says which lines could (`readingNotFinal.mayClose`), and a letter typed into ordinary text matches none. `src/lib/test/perf/unfinished-walk-cost.test.ts` pins both halves: no walk for a plain keystroke, one walk for a typed `$`. When an edit leaves a block waiting, the walk goes down instead and reads every line below until one could close it, so typing the first line of an unclosed `:::note` at the top of a long document pays for the whole document twice on every key, once to look for the closer the write would give it and once for the walk. The same file pins that row too, and two for fences. A ` ``` ` typed at the end of a long document walks nowhere, since an open fence takes in everything below it and can't be waiting above anything. And breaking an opener over a long document rereads what's below once, not once per block it swallows.

A link definition waits on no line you could name, so a key under blocks that no blank line parts walks up them to see whether one still waits on a title. The walk keeps what each pair of blocks answered and reads each block's bytes once, so it asks nothing twice, but it still touches every block up to the nearest blank line. In Chromium on a production build, a letter at the foot of 2,000 link definitions with no blank line among them takes about 0.4 ms longer than it did before the walk, and about 1.6 ms longer at 8,000 (2.7 ms in a paragraph right under them; measured 2026-11-12). `src/lib/test/perf/keystroke-wait-cost.svelte.test.ts` pins the asks and the one read a block. A blank line ends the walk, so most documents never start it.

So a keystroke pays for the size of whatever sits right above the join it touches, plus a line. Two routes pay a lot of it today:

- a write in a container's last child, with a block right below the container (a list standing above indented code absorbs it, say): **~34-37 ms** per keystroke at ~650KB, against ~0.5 ms with the ask off. Tracked as issue #182.
- a write in a block flush under a big one, like a heading right under a giant list: every keystroke in the heading parses the list. `src/lib/test/perf/flush-join-read-cost.test.ts` pins the bytes (the list whole plus the heading's line), so a change here shows up as a changed row rather than a surprise.

It's the interior-typing axis's twin at the other end, and a different cost: the ask parses bytes where the rebuild read children, so the child spans do nothing for it. The gated fixtures are single top-level blocks, so no ceiling sees it. Reading only the part of the upper block that could still take the next line would bound it, but that's a correctness question of its own (a list item's bytes read as a list, a quote's tail doesn't read alone), so the whole block it is.

## Costs beside the keystroke rows

Six more costs are measured without being keystroke axes.

**What a range covers** gets worked out once per selection change (`rangeCoverage`, what the overlay paints from; a copy or a delete asks again when it runs). It walks every block the range covers, so it grows with the selection rather than the screen, but it grows linearly. Ctrl+Shift+End from the top of a 2MB single list (about 51k items) takes **~115 ms** in node, measured 2026-09-29, and `src/lib/test/selection/range-coverage-cost.test.ts` keeps it linear by pricing the same selection at N and 4N blocks. Not gated.

**The toolbar's cross-block pressed-state read** walks the selected range rather than the mounted set. It's memoised per (selection, content version) and answers every registered mark from one decomposition, so a four-button toolbar pays one pass per selection change instead of four: **3.6 ms** at 500 blocks and **12.7 ms** at 2000, node-measured over a document of 76-byte paragraphs each wholly covered by `strong`. The read was driven through `makeKeydownEnv`, the cross-block test harness, so the endpoints came off `SelectionState` the way production reads them; a harness that hands the read plain endpoint literals moves the absolutes several-fold. A shift-drag still pays it per event, every event being a new selection.

Over a grid the walk is per covered cell: a whole-table selection across a 180k-cell fixture reads in about 96 ms in node, and the toggle that follows it in about 446 ms. Not gated.

**The single-block half of that read** is memoised too, on the block's own bytes and the selection rather than a composed key, since the display there is the block's whole raw. A `selectionChange` fires on every keystroke, so a four-button toolbar over a large paragraph costs one coverage parse of that block instead of four, O(block) either way. No ceiling of its own; it rides the gated typing rows wherever a toolbar is mounted.

**The container kind re-derivation** parses the container's whole raw when its opener line's verdict moves (a typed `> [!TIP]` turning a blockquote into a GitHub alert). That's one parse per kind transition (~53 ms on a 1MB blockquote, against ~5 ms for the neighbouring keystrokes), and it's the feature doing its work, not an axis. Ordinary typing on an opener line never reaches it, because the check compares what the line opens as, not whether it changed. Where that does cost something:

- **An opaque container** (a `:::` directive, a diagram) reads its metadata from a parse of its bytes. An edit that moves its opener or closing line pays one parse of the container, which is what the keystroke that lengthens a fence costs. Typing in a titled directive's title moves the opener too, but skips the parse, because no metadata comes from the title row. Typing in the body moves neither line. `kind-rederive-gate.test.ts` counts all three on the keystroke's own route.
- **A list item** keeps its metadata on its first line (a quote holds none), so a keystroke there reads that one line alone. It parses the item's own bytes only on the keystroke that changes what the marker reads as (a space typed right after `- `), and that parse is the size of the item, never the list; `strip-reread-cost.test.ts` counts the bytes.
- **A wider marker that moves lines out of the item** is the one case that reads more: the list then reads whole, and the blocks it read go to the list around it, which asks the joins beside them.

**A byte splice inside a big container** (a plugin's `edit()`, and the range gestures moving onto it) reads only the children its change reaches, so its read doesn't grow with the container. `src/lib/test/perf/splice-window-cost.test.ts` counts the bytes parsed at N and 4N children for a list, a quote and a table. Putting the caret down afterwards works the same way: the child spans say which child holds the caret's byte, and only that child's lines get matched up with the container's, so the whole commit is ~10 ms at 10 MB in node for all three (measured 2026-11-08; `byte-map-growth.test.ts` counts those lines at N and 4N). A splice deeper than one level, or one that might reach past its children, reads the whole top-level block (`commit-and-undo.md` § The byte splice says when). A copy in there is still O(container), though: it reads the marker off every line of the container it sits in, ~150-200 ms at 10 MB.

**A key in a big code fence** rewrites the runs of 64 lines it touches, and colour spans sit only on the runs within a screen of what's shown, so what a key writes doesn't grow with the fence (`blocks/code/big-fence-writes.spec.ts` counts the nodes at 500 and 10,000 lines). Two things still do. The body's text is read back and laid out whole, about 0.1 s a key at 10,000 lines. And highlight.js can't start from the edited line, so working the colours out reads the whole body. While that fits a frame (a few hundred lines of JavaScript on a laptop), every key colours exactly. Past it, a key in a typing burst keeps the colours it had, moved with its edit, and the exact ones land when the burst ends: about 0.2 s of main thread at 10,000 lines, read by the `code-colours-10000` A/B row. A letter at the end of a 10,000-line fence went from about 1.3 s to about 0.17 s in Chromium on a production build (measured 2026-12-13, on battery).

**And flat documents**, since someone always asks: a keystroke there is O(viewport) like every other shape, unless a whole-document derivation is live (the third axis above). A byte splice there measures only the blocks its windows hold (`src/lib/test/perf/splice-top-level-cost.test.ts`), though it still copies the top-level list once. A range gesture reads the document's text off what the editor keeps of each block across writes, and `doc.text` checks those blocks against the tree once a write, so the first read after a keystroke costs what the next one does. A paste or a drag holds its range across its await at no walk over the blocks while nothing is written, and at one walk after a write (`src/lib/test/perf/held-range-cost.test.ts`), so a paste that never waits pays nothing for being able to. If a harness of yours says otherwise, check it isn't reading the whole `$state` children array while it waits for the edit to land: that once passed for an O(top-level count) axis.

## The numbers and the gate

`src/lib/test/perf/baseline.json` holds the exact numbers and the machine spec, and when this doc and that file disagree, the file is right. The README's performance charts have their own recording, `scripts/docs/perf-chart-data.json`, which says what machine and version it's from. To refresh them, record it again on a quiet machine, run `node scripts/docs/render-perf-chart.mjs`, and update the date and machine in the README's caption.

Four commands measure the editor over shared deterministic fixtures, and two of them are gates. Work out which one you're looking at before you panic about a number.

| Command | Layer | What it does |
| --- | --- | --- |
| `npm run perf:editor` | bench (Vitest) | parse / clone / ancestry-rebuild / snapshot-push timings, written to `perf-results/` |
| `npm run perf:e2e` | browser | fixture load wall-time plus per-keystroke p50/p95 through real Chromium; report only |
| `npm run perf:check` | **a gate**, one desktop's numbers | builds the app, previews it, and gates keystroke p50 against `baseline.json` on that production build; fails on regression |
| `npm run perf:compare` | **a gate**, any machine | builds the tip and the newest release side by side, times both, and fails when a row got slower than the release ([below](#the-ab-gate-on-any-machine)) |

The browser and gate scripts arm their own env switches (`PERF`, plus `PERF_GATE` and `PERF_PROD` for the gate). Outside them, in the full `npm test` suite for instance, the `e2e-perf` specs self-skip in seconds.

### What is gated, what is report-only

| Rows | Status | Enforced by |
| --- | --- | --- |
| The A/B probe's rows (`src/lib/e2e/perf-ab/gestures.spec.ts`, less its `OUT_OF_GATE` set), the tip against the newest release | **Gated** | `npm run perf:compare`, or `perf-ab.yml` with `gate` on GitHub; each row's limit is in `scripts/ci/perf-ab-limits.json` |
| `e2e` keystroke p50 (`GATED_ROWS` and `CONTAINER_INTERIOR_ROWS`) | **Gated** | `npm run perf:check`, over a production build; deliberate, not in `npm test`. Ceiling = baseline × 1.1 + 5 ms, × `PERF_RUNNER_SCALE` (1 locally, the tight gate; CI sets 2.5) |
| `e2e` keystroke p95 on the ten 1MB rows (seven in `GATED_ROWS`, three in `CONTAINER_INTERIOR_ROWS`) | **Gated** | `npm run perf:check`, a fixed ceiling of 100 ms × `PERF_RUNNER_SCALE`. It's a backstop, not the main guard: work that runs after a keystroke's sample ends shows up only when a later sample waits behind it, so a count test is what holds such work at zero (`src/lib/test/perf/caret-move-byte-reads.test.ts`) |
| `flat-prose-10MB-structural` (a top-level Enter and Backspace) | **Gated** | `npm run perf:check`, the same ceiling formula over the p50 per edit. A top-level split or merge rebuilds the whole windowing model, which no typed character does, so a change that makes one read the whole document reds this row |
| `many-small-blocks-1MB-range-removal` (Backspace over a range across three paragraphs) | **Gated** | `npm run perf:check`, the same ceiling formula over the p50 per removal. Its baseline is what the key cost before range edits moved onto the byte splice, so a range edit that reads the whole document to make its answer reds this row |
| `<shape>-1MB-paste-text` and `<shape>-1MB-paste-blocks` over `many-small-blocks`, `giant-single-list` and `giant-single-blockquote` (two lines pasted at a block's end; blocks pasted mid-block), and `many-small-blocks-1MB-paste-over-range` (two lines over a range across three paragraphs, one commit) | **Gated** | `npm run perf:check`, the same ceiling formula over the p50 per paste, timed to the call's promise. Text commits as its block's own write and blocks as one byte splice, so a paste that reads the whole document to make its answer reds its row |
| `giant-single-blockquote-1MB-range-removal` (Backspace over a range across two paragraphs of a giant quote) | **Gated** | `npm run perf:check`, the same ceiling formula over the p50 per removal, each right after the undo of the last. A range edit that lays out the whole quote to read the lines near its range reds this row |
| `many-small-blocks-1MB-copy-first`, `giant-single-blockquote-1MB-copy-first`, `giant-single-list-1MB-copy-first`, `giant-single-list-10MB-copy-first` (a copy right after a write) | **Gated** | `npm run perf:check`, against the same copy made again in the same run: that p50 × 1.1 + 5 ms, where `PERF_RUNNER_SCALE` scales the 5 ms alone. What a range edit reads of a container is laid out once per content version, and the document's text comes off a record kept across writes, so a copy that pays for the whole container, or for every block of a flat document, after each write reds this row |
| `many-small-blocks-1MB-reading-new-paragraph` (the first letter of a paragraph Enter just opened, with a listener reading a position) | **Gated** | `npm run perf:check`, against the same letter typed with no listener in the same run: that p50 × 1.1 + 5 ms, where `PERF_RUNNER_SCALE` scales the 5 ms alone, since both halves ran on one machine. That letter's fix-up writes the block beside it, so a write that named no blocks costs the listener every block and reds this row |
| `caret-frame` rows A and B (the drawn caret lands with the letter, on the browser's caret box) | **Gated** | `npm run perf:check` and `perf:e2e`, as counts with no baseline, typing a key a frame into 1MB documents: zero frames where the drawn caret trails the letter by a pixel, a largest difference of a pixel, and zero frame paints that moved the bar |
| `caret-frame` row C (moves the browser makes: arrows, ArrowDown in a block, clicks) | **Gated** | The same runs, at most the blessed `caretFrame.browserMoves.lagFramesPerMove` lagging frames per move in `baseline.json` |
| `counters` (structural amplification, clone byte parity, quote and list item line reads) | **Gated** | Hard ceilings in `counters.test.ts`, inside the commit gate (`test:editor:perf`, which `npm test` runs); `amplification.test.ts` is its report-only sibling that logs the factors. Clone byte parity: a clone serializes to exactly its source's byte length |
| `parse`, `snapshot*`, `ancestryRebuild` | **Report-only** | Nothing; dev references, environment-sensitive, read them as orders of magnitude, not targets (see baseline.json's own note) |
| p95 on the 10MB rows, and the `single-giant-paragraph` rows | **Report-only** | Nothing; a 10MB row types 15 keystrokes, so its p95 is its slowest one and a single GC pause moves it, and the giant paragraph is the first axis above |
| `rung-*` (an installed inline syntax handler) | **Report-only** | Nothing; printed by `npm run perf:e2e`, skipped by the gate (why: below) |
| `arrival-widget-only`, `arrival-mixed` (an arrow into a paragraph of widgets, alone or after one letter) | **Report-only** | Nothing; printed by `npm run perf:e2e`, skipped by the gate. The two rows that time an arrow rather than a keystroke |

A gated row and the ceiling the formula gives it, from the 2026-08-26 bless:

```ts
// baseline.json, e2e section
"flat-prose-1MB": { "loadMs": 72.3, "keystrokeP50Ms": 2.7, "keystrokeP95Ms": 6.4 }
// the gate's ceiling for that row's p50
(2.7 * 1.1 + 5) * PERF_RUNNER_SCALE; // 7.97 ms locally; 19.925 ms on CI, where the scale is 2.5
```

And the three counter ceilings, on the fixtures `counters.test.ts` uses (the first two run as written; the third is the gist, and the test has the setup):

```ts
const nested = parse(generateFixture('nested-containers', 100_000));
containerRawBytes(nested.children) / docByteLength(nested); // 3.55; the ceiling is 3.9
const tables = parse(generateFixture('table-heavy', 100_000));
containerRawBytes(tables.children) / docByteLength(tables); // 1.96; the ceiling is 2.2

// The deepest chain of generateDeepNested(8, 2_000) rebuilt in full, under the perf instruments,
// against the lines its quotes and list items hold: 4 reads over 80 lines.
perfSnapshot().stripLinesRead / linesInTheChain; // 0.05; the ceiling is 0.06
```

The third one is there because a quote or list item rebuild reads its own previous bytes, so the lines you didn't touch keep their spelling. A line already in the container's own spelling (`> ` and then the text, say) gets matched without being read at all, so on that fixture only the list items' opening lines get read. A rebuild that starts reading every line again is the kind of slowdown a report-only timing row lets through without a word.

The gated set, precisely (23 rows): flat-prose, nested-containers, reference-heavy, table-heavy and many-small-blocks at 1MB; flat-prose, many-small-blocks, reference-heavy and the three giant-single containers at 10MB; the container-interior rows (list, blockquote and table at 1MB, list at 10MB); two live-mode 1MB rows (flat-prose, nested-containers) ceilinged at their source twins; two many-small-blocks rows (1MB, 10MB) typed with a listener reading a position's byte on every edit, ceilinged at their no-reader twins; the first letter of a new paragraph with that listener, held to the same letter without it; the structural-edit row on flat-prose at 10MB; a copy over a range in the giant list at 10MB; and a removal over a range in many-small-blocks at 1MB. `single-giant-paragraph` is the one shape gated nowhere, being the axis. The caret-frame rows sit beside them, and they also print the drawn caret's paint time (`caretPaintMs`, from the first repaint request to the paint) and Event Timing's `keydown` to next paint, both report-only. Ceiling and baseline bumps are deliberate decisions, never a reflexive edit to make a red run go away.

### Environment scaling, and the red you will see

Ceilings derive from baselines measured on the calibration machine (the pinned dev machine `baseline.json` names). A slower environment scales the whole ceiling via `PERF_RUNNER_SCALE` instead of re-blessing baselines per host. Local runs stay unscaled, which is the tight gate. CI sets the scale in the workflow from its measured slowdown, which makes the CI perf job a gross-regression net rather than a precision instrument. Both run the same command.

**On any host that isn't the calibration machine, an unscaled `perf:check` reads red by design.** Measured 2.2-3.4x on pure JS on a laptop, and no single scale factor tracks that spread across rows. So when yours reads red, that's not you breaking the editor. Treat a non-pinned-host run as diagnostic, not as a regression signal. For a check that holds on your machine, run `npm run perf:compare`.

### The A/B gate, on any machine

`npm run perf:compare` reads the tip against the newest release tag, or a ref you name (`npm run perf:compare -- v0.11.5`). Both get built and timed in the same run, each row on one build and then the other, back to back, so the machine's speed cancels out. On GitHub it's `gh workflow run perf-ab.yml --ref <branch> -f gate=true`.

The gate times four rounds. Each round gives a row one ratio, the tip's p50 over the release's, and the gate judges the median of those ratios. It never pools samples across rounds, since a slow stretch of the runner tends to land on one build at a time and pooling reads that as a regression. A row fails when that median is past its limit in `scripts/ci/perf-ab-limits.json`: a ratio, plus a floor in milliseconds so a 2 ms row can't fail on 0.2 ms.

A row is **unsure** when its rounds land on both sides of the limit, or when one build ran it at two speeds. The unsure rows whose median is past halfway to their limit get two more rounds on their own, since two more rounds seldom take a row from under halfway to past its limit. Every row is then judged on the median of all the rounds it has, and the table names the unsure ones.

A row that got slower on purpose gets an allowance in `scripts/ci/perf-ab-allowances.json`, one entry each:

```json
{ "row": "tab-item", "refs": ["v0.12.0"], "ratio": 1.6, "why": "one edit for a run of items" }
```

`refs` are the refs compared with, by name or sha. When a row passes without its allowance, the table says so, and the entry goes.

### What `perf:check` actually gates

The dev machine is the pinned hardware, and same-machine run-to-run p50 spread is a few percent, so an absolute baseline plus tolerance catches regressions without a CI runner. It measures a production build, which is what makes the numbers the editor's rather than Vite's. A dev-server run measures Vite's transform overhead and Svelte's dev-only bookkeeping alongside the editor, and the container rows are how far apart those two readings can be. Re-bless the baseline after a Chromium/OS/toolchain bump moves the floor.

It gates **steady-state** p50, which means it's blind to a one-slow-keystroke regression: a single slow first-edit full re-render barely moves a 30-sample median. That class is guarded separately, by `block-render-scoping` inside the fast `npm test` gate, an e2e spec that reads the perf instruments to count how many blocks an edit re-rendered and fails when the count fans out.

### Why the `rung-*` rows report rather than gate

An inline syntax handler is a plugin's recognizer installed at one priority in the inline parser's ordered list, and the `rung-*` rows are what typing costs with one installed. Every other ceiling measures an _empty_ inline registry, because the editor route installs no plugins. These rows stay ungated for two reasons, both about what a ceiling would mean rather than about runtime:

1. The cost belongs to whichever plugin registered the trigger. A recognizer is the plugin's code, so a ceiling here would pin a number the editor doesn't own and would move under a plugin's own release.
2. No clean control exists. Each row measures its fixture twice, on `/test/plugins` where the handler is installed and on the plain editor route, but the plugins route also installs eight base plugins (two of them whole-document derivers), so the delta bounds a handler's cost from above and isn't attributable to the handler alone.

Each row records its mounted-widget count, so a row whose plugin silently stopped installing fails rather than reporting the control number as the handler's.

### Fixtures

`src/lib/test/perf/fixtures/generate.ts` builds nine seeded shapes at any byte target: flat-prose, nested-containers, many-small-blocks, single-giant-paragraph, reference-heavy, table-heavy, giant-single-list, giant-single-blockquote, giant-single-table. The same (shape, size, seed) always yields identical bytes, golden-pinned, so numbers stay comparable across runs and machines.

```ts
generateFixture('flat-prose', 1_000_000).slice(0, 40);
// '## juliet hotel november kilo\n\ncharlie i'   (NATO-alphabet prose, about a megabyte of it)
```

### Instruments

`src/lib/perf/instruments.ts` holds the dev-mode counters (snapshot clone bytes, a rebuild-depth histogram, parse timing, line reads, an undo live-byte gauge, and more; the snapshot below shows every one). Recording is off until enabled, and the switch only arms under dev/Vitest, so production pays one boolean check per record site. On `/test/editor` the test bridge exposes them as `__test.perf.enable()` / `.reset()` / `.snapshot()`, callable from DevTools or `page.evaluate`.

The shape a snapshot comes back in, from a node-side probe that parsed one 10KB fixture and computed one block's inline tree (the browser bridge hands you the same object, with the render, mount, and keystroke fields filled in):

```ts
perfSnapshot();
// {
//   snapshotCount: 0, snapshotCloneBytes: 0, rebuildDepths: {}, containerKindReparses: 0,
//   containerReparseBytes: 0, openerLineReads: 0, stripLinesRead: 0,
//   parseCount: 1, parseMsTotal: 0.3, parseBlockCount: 57, parseBytes: 10179, inlineComputeCount: 1,
//   formatCoverageReads: 0, screenReads: 0, undoLiveBytes: 0, undoEntryCount: 0,
//   blockRenderCount: 0, blockRenderMsTotal: 0, keystrokeInPageMs: [], caretPaintMs: [],
//   caretFrameMoves: 0, caretPaints: 0, caretLookComputes: 0, caretLookNodeVisits: 0,
//   caretLookOffsetWalks: 0, caretLookPreviews: 0, caretLookParses: 0, blockRenderPaths: [],
//   mountedBlockCount: 0, decorationRuns: 0, islandRebuilds: 0, islandKeyScans: 0,
//   heightTableBuilds: [], neighbourPasses: 0
// }
```

The undo gauge is push-sampled: it updates only when a snapshot is pushed, and undo, redo, and clear don't refresh it. Read it as "live bytes as of the last push", not a live value.

### One caveat on every non-gate number

The bench and browser layers run under DEV (Vitest, and a development build in the browser) with invariant assertions active, so every timing they print is a conservative upper bound on production, not a production latency. The real thing is faster than what you're reading, never slower. The gate is the exception: `perf:check` measures the production build.

## Two architectural decisions

**Container raw materialization.** Container nodes keep their full materialized outer source text. That spends memory on the amplification axis (the bytes containers store over again) to buy it back on the undo axis, via structural-sharing undo. The only budget-busting cliffs (clone time proportional to node count, and a multi-GB undo-stack heap) both sat on the undo axis, and clone-on-write keyed by child ids eliminates both, while the amplification is linear and bounded at realistic sizes. Deriving container raw instead would fix the cheap problem and leave the expensive one.

The standing evidence is the combined depth-x-size axis in `container-raw.bench.ts`, and its prose twin. A _full_ re-materialization is what every structural edit pays. A quote or list item checks each line against its own previous bytes, so the cost is per line as much as per byte:

- **Prose-length lines** (the deep prose rows): under a tenth of a µs per line, which comes to about 1.3 µs per KB.
- **One long line per level** (the deep-nested rows): around 0.15 µs per KB, since there are hardly any lines to check.

Both kinds of row rebuild a chain nothing changed in, and the unchanged lines above and below an edit go through as one slice of the old bytes. An edit's own lines get written line by line on top of that, which in my runs made a prose chain with one typed line about a third slower than the untouched one. So realistic deep nesting stays in the floor class (microseconds to a few ms), and the superlinear tail is confined to adversarial shapes (under 2 ms at depth 16 × 100 KB). Depth isn't the variable; the bytes and the lines each enclosing container holds are. The rows are the `ancestryRebuild` section of `baseline.json`, report-only like every bench row, one epoch per re-bless.

**Keystroke-latency attribution.** The dominant steady-state keystroke cost is framework reactive-flush work proportional to the number of _mounted_ components. It sits outside every boundary where the editor's own code hands off to the next piece. Only the edited block re-renders, and parse, inline refresh, ancestry rebuild, and snapshot each run about one unit, yet the flush scales linearly with mounted block count. Which is the annoying part: no amount of tuning inside the editor's own code touches it. The only lever that turns O(mounted) into O(viewport) is to genuinely unmount off-screen blocks. Hence virtual rendering.
