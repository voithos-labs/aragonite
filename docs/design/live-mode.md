# Live Mode

`presentationMode="live"` is the fifth of the five presentation modes, which run from raw source up to fully rendered. It hides every Markdown marker standing over content, and nothing brings one back, not even the caret walking into the construct (that's preview-inline's trick). Well, one thing does: a `:::` container's opener line shows its source while the caret's on it, if there's another name to type there (§ 4.1). The document stays editable the whole time. Like every mode it's CSS over the one render path (`editor.md` § The editing surface), so the bytes and the offsets are the source document's. What live changes is editing. A caret next to a marker it can't see needs answers the other modes never had to give, and this doc catalogues them.

A `live-mode.md § 4.x` citation in source or a test resolves to § 4 below, and those numbers never move. Jump by section:

| § | Section | What's in it |
| --- | --- | --- |
| [1](#1-the-problem) | The problem | why a hidden marker is an editing problem and not just a paint one |
| [2](#2-the-discipline-candidates-verified-by-the-painter) | The discipline | how every rewrite checks its own bytes before writing them |
| [3](#3-policy-is-data) | Policy is data | the table where each construct declares what its delimiters do |
| [4.1](#41-what-live-never-writes) | What live never writes | the two prohibitions every rule applies, and a loaded document that already breaks them |
| [4.2](#42-typing-at-a-hidden-edge) | Typing at a hidden edge | which side of an invisible delimiter a typed byte lands on |
| [4.3](#43-format-toggles-at-a-collapsed-caret-pending-marks) | Format toggles at a collapsed caret | what Mod+B does when there's nothing to show for it, and what it does over a selection |
| [4.4](#44-cutting-a-construct-open-splits-and-destructive-presses) | Cutting a construct open | what happens to delimiters an Enter or a delete cuts through or empties |
| [4.5](#45-joins-clean-up-where-they-meet) | Joins clean up where they meet | the cleanup every destructive join runs where two pieces of text meet |
| [4.6](#46-the-link-card) | The link card | the only way to read or change a link's destination while live paints none |
| [4.7](#47-the-code-rail) | The code rail | the way into a code fence's language label, and the host's affordances |
| [4.8](#48-what-the-hidden-markers-would-have-explained) | What the markers would have explained | the name a typed kind change leaves on its block, and the mark a hidden hard break leaves |
| [5](#5-what-does-not-change) | What does not change | the things live leaves exactly as source mode has them |

Where the same material lives elsewhere:

- `docs/guide/consumer-guide.md` § Presentation modes: the consumer-facing statement of these rules.
- `src/lib/e2e/requirements/presentation/`: the `presentation-live-*` files pin each behavior as e2e scenarios.
- `docs/contributing/codebase-map.md`: where each behavior lives in the code, indexed by behavior.

## 1. The problem

Hiding a marker is easy. Editing next to one nobody can see is where it gets interesting.

Take `Some **bold** text` in live mode. Each `**` (a marker run, from here on: the consecutive delimiter bytes of one inline construct) paints at zero width, so one screen position, the one right after `bold`, names two raw offsets: before the closing `**` and after it. Every delimiter in the document has that shape, and you can type against it, cut through it, or empty what it encloses without ever seeing it. Each rule in § 4 answers one of those cases. Each also lives at one place every gesture crosses, rather than once per entry path, so a new gesture gets it without asking.

## 2. The discipline: candidates, verified by the painter

A live rewrite never trusts its own reading of the bytes. It builds a candidate byte string and asks the render path what that candidate would show, through `renderedText` (`core/inline/visibility.ts`). I'll call that check the painter. The rule it enforces: the screen after the write shows exactly what the gesture claimed, and live only drops or writes bytes the user never sees.

The painter's idea of the screen comes from one rule, `familyHidesText` in the same file, which says which spans a mode leaves on screen. The caret walk (the traversal in `browser/` that maps DOM positions to raw offsets, its segments in `browser/painted.ts`) reads the same rule, and a lint fails any third place that works out what's hidden on its own.

The mode read and the painter, on one block (`reading` is the editor's `Reading`, from `schema/reading.ts`: its grammar, link resolver and mode in one object):

```ts
const raw = 'Some **bold** text';
const inlines = parseInline(raw, 0, raw.length);
const opts = { grammar: reading.grammar };
const live = screenVisibility('live', { chromePaints: false }); // { hidesMarkers: true, chromePaints: false }

renderedText(inlines, raw, live, opts); // 'Some bold text'
renderedText(inlines, raw, screenVisibility('source', { chromePaints: false }), opts); // 'Some **bold** text'
```

The details:

- A rewrite says which reading it wants. Either the block's own screen, as above, which decides what a press may touch; or `CONTENT_VISIBILITY`, the content behind every marker family whatever the block paints (a marker family: one class of marker the renderer paints, so emphasis delimiters, fence lines, reference labels). The second is for a before/after diff: the content shown before the rewrite has to equal the content shown after it.
- The content reading is only honest where the block's chrome is hidden (chrome: a block's marker furniture, the `# ` or the fence line, as opposed to its content). Over chrome the user is looking at, it would call those bytes unseen and hand the rewrite permission to drop them. So the rewrites that can drop bytes through it (the split rebalancer, the join cleaner, the edge delete) first decline a side whose chrome paints. The ones that only add bytes (the typing position, pending marks), and the link card, which writes what the user asked for, take it without that check.
- A candidate that fails isn't written. A split, a join or a typed byte falls back to the byte-literal edit, which may put markers on screen rather than drop a byte the user saw (§ 4.4 lists the shapes). A destructive press the edge branch owns (§ 4.4), a toggle over a selection and a link card edit write nothing.

## 3. Policy is data

How a construct behaves at its hidden edges is one row in the inline-construct policy table (`schema/inline-construct-policy.ts`). The rewrites read rows, never lists of kinds, so a new markable construct costs a row and not a new case at every toggle surface. A plugin's `mark()` holds a row of the same shape while an editor runs it, and so do each side of a `markerPair()` and a `wrap()`.

```ts
getInlineConstructPolicy('strong');
// { edgeAffinity: 'left-sticky', autoUnwrapOnEmpty: true, splitBehavior: 'close-and-reopen',
//   revealable: true, prose: 'all',
//   mark: { nestingRank: 0, markerBytes: '**', command: 'format.toggleStrong' } }
getInlineConstructPolicy('link');
// { edgeAffinity: 'never-extend', autoUnwrapOnEmpty: true, splitBehavior: 'close-and-reopen',
//   revealable: true, followEdit: 'card', prose: 'content' }
getInlineConstructPolicy('text'); // undefined: no row, so no live-mode behavior at all
```

Field by field:

- `edgeAffinity`: which side of the delimiters a typed byte lands on (§ 4.2).
- `autoUnwrapOnEmpty`: whether emptying the construct takes its delimiters with it (§ 4.4).
- `splitBehavior`: what a cut inside it does, whether it's Enter (§ 4.4), a pending mark stepping out of it (§ 4.3) or a delete through it (§ 4.5). `close-and-reopen` closes it before the cut and reopens it after, and `plain` leaves the literal cut. `whole` (an autolink, an escape) says no part of the construct stands alone: Enter moves the cut to its nearer edge, and a delete whose every cut unmakes it takes it whole. A widget no row covers (a plugin's emoji or formula, an entity, a `<br>`) moves a cut the same way.
- `revealable`: whether preview-inline may show its markers when the caret enters.
- `followEdit`: whether a click follows the construct, and how "Edit link" and Mod+K edit it then. A link and an autolink both say `'card'`, which opens the link card (§ 4.6). The follow path reads this too, so nothing follows that can't be edited.
- `prose`: how much of the construct is text the author writes, which decides where a trigger like `#` may open the inline menu. All of it (bold), only its content (a link's text, not its URL), or none (a code span, an image). A kind whose row declares no `prose`, or that has no row at all, counts as all of it, unless it's an inline widget (a plugin's formula), which counts as none.
- `wrap`: a wrap's own rules for a range, a split and the keys at its edge (`schema/wrap-rules.ts`), which its maker brings, so an app with no wrap doesn't load them.
- `mark`: what a format chord writes for it. The delimiter run, the rank it nests at when one insertion carries several marks, the command that toggles it, and a wrap function for a kind whose delimiters depend on what they enclose (a code span sizes its backtick fence past the longest run inside it).

The split rebalancer (§ 4.4) and the join cleaner (§ 4.5) are one function each for every construct, reading these rows (`core/inline/live-edit/`). Each has one caller for a block, `tree-operations/node-ops.ts` for the rebalancer and `tree-operations/leaf-range.ts` for the cleaner. A wrap's split also calls the rebalancer, on the text inside it.

Two things stay outside the table on purpose, and a lint records both with their reasons so they can't drift:

- The caret-edge dispatch's list of handlers. That's a total order over gesture families (which press wins when several could claim the key), a different question from a per-construct row.
- Whether a destructive key or a join takes a construct whole. That's a fact about one node, not about its kind: an empty link `[](url)` paints nothing though its kind normally encloses content, and an image's alt text is content though the kind renders as an atomic widget (a `contenteditable="false"` span the caret can't enter). The one place a row answers it: a cut no candidate reads back right takes a `whole` kind whole (§ 4.4). The inline-widget registry is the second table, and it answers the widget question. `image` sits in both, legitimately.

## 4. The editing rules

### 4.1 What live never writes

Two prohibitions, and every rule below applies them:

- **No invisible residue.** A delimiter pair enclosing nothing paints as nothing, so live never writes one, and removes one wherever an edit would create it. A plugin's marker pair is the exception: emptying the text between its sides keeps both, and a removal that takes one side and keeps the other puts it back (§ 4.5). So is a plugin's wrap, which holds data nobody can see: emptied, it stays.
- **No unverified drop.** Bytes leave the document only when the painter confirms the reader never saw them (§ 2).

A document can already hold such residue when it loads: a `#` typed before its heading has a word, a fence before its first body line, a loaded `[](url)`. There the prohibition falls on the paint rather than the bytes. Chrome may hide only while it stands over content, so a construct with none shows its markers dimmed, exactly as source mode shows them. An empty wrap draws a small mark instead, wherever it stands, and a line holding nothing else is a blank line with that mark.

One row gets that look on purpose. A `:::` container's opener line (`:::note Heads up`) is where you type the container's name, so while the caret is on it the line shows its `:::note` dimmed, the way source mode does. That goes for a type with several names, like the callouts, and for a `:::name` no plugin claims. A type with one name (a `:::carousel`) has no other to type, so live mode never shows it: the line keeps its title look with the caret in it, and an untitled one is a blank line the caret stands on. Its row carries `data-name-hidden` in place of the attribute below. The price is that you can't delete the colons to unwrap such a box, so its type should offer a command that does (the carousel has "Ungroup pictures"). The preview modes and source mode show the name either way.

Off the line you get the container's own look: an admonition's icon and title (or its kind's name, when it has no title), or a generic directive's `:::name` as a dimmed copy the container draws, so that line looks the same either way. A press that puts the caret there shows the name when the button comes up, so the title stays under the pointer while you click, double-click or drag; a line with no title has nothing to keep still and shows its name at once. The row's element carries `data-source-at-caret`. With a title it shows its markers while focus is on it, except that a held press (the editor's `data-press-held`) keeps the paint it began with until its block's `data-focused` catches up; the stylesheet and `browser/painted.ts` read that the same way. An arrow from another line, Home, a click, ArrowLeft over a selection that Shift+Home, Mod+A or a press began, PageUp, Tab and a script's `focus()` still land as if the name were hidden: at the title's start, or the line's end when there's no title (`browser/offsets.ts` :: `arrivalRawStart`). ArrowLeft walks on into the name and the colons, for when you mean to edit them, and over a selection Shift+Arrow made there it rests where the selection starts. A letter, digit or dash typed at the end of a bare `:::note` starts the title (`:::note x`) instead of a longer name, unless the longer name starts another the editor knows; a name it doesn't know just grows.

```ts
// opts as in § 2
const empty = '[](https://x.example)';
paintsOnlyChrome(parseInline(empty, 0, empty.length), empty, opts); // true: nothing behind the chrome
renderedText(
	parseInline(empty, 0, empty.length),
	empty,
	screenVisibility('live', { chromePaints: true }),
	opts
); // '[](https://x.example)': the markers paint, dimmed

const full = '[x](https://x.example)';
paintsOnlyChrome(parseInline(full, 0, full.length), full, opts); // false: the chrome hides
```

The painted state decides three things: where a caret can land, which side an inserted byte lands on, and what a destructive key next to the construct may take. A painted delimiter is a byte the reader saw, so § 2's license to drop it doesn't apply and the press takes it like any character. A block's own structural gate reads the mode instead, so the modes still differ there: Backspace at raw offset 0 of a painted `# ` takes the whole construct in one undoable press and leaves an empty paragraph, where source mode at the same offset leaves the document alone.

The wiring, for the curious:

- Each block surface marks its walk container (the contenteditable element the caret geometry reads) with the content-empty condition on every render, and the two consumers of the hiding rule, the stylesheet and `browser/painted.ts`, read that mark under the same modes and over the same marker families.
- The preview modes take the same rule; reading mode doesn't, since it takes no keystrokes.
- Without the rule such a block would have no position a caret can sit at, and the focus entry every caret route crosses refuses a block like that in dev.

### 4.2 Typing at a hidden edge

A byte typed where a marker run sits is placed by the edge resolver (`components/blocks/text/edge-seat.ts`). The rule is a word processor's: the letter takes the format of the visible character before the caret, and at the start of a line, the one after.

It doesn't matter how the text got there. A hardware key, a soft keyboard, an autocorrect replacement, an IME commit, a paste and a character typed over a selection across blocks all end in the same write, and that write is where the text gets moved (`caret/next-insertion.ts`). The browser (or the paste) puts the text in wherever it likes, the editor reads it back, and the write moves it to where the rule says (an IME run, which can't be stopped per keystroke, gets moved once at its commit). The answer is read off the screen position, never off the raw offset the browser happened to leave the caret at, so `**bold**|` gives one answer whether the caret sits before the hidden `**` or after it. Two places decide earlier, though: the auto-pair asks the same question at `beforeinput` (what a delimiter writes depends on where it lands), and a character typed over a selection inside one block goes wherever the join puts it (§ 4.5).

- A `never-extend` kind (link, autolink, image, escape, hard break) takes nothing at its edge, so the byte lands outside its delimiters, whichever side that is. Two halves of a URL are not two URLs, and a byte between an autolink's brackets would rewrite where the link goes.
- A `left-sticky` kind (emphasis, strong, strike) takes the letter when the character before the caret is its own. Arrows move the caret like anywhere else, with no stop at the edge: the caret's shape is how you tell (`docs/design/selection.md` § The drawn caret).
- A side of a plugin's marker pair (`joins-after` or `joins-before`) is all marker and draws nothing. A letter typed at it goes to the side its pair calls its text, by default the text between the two, so an empty pair holds the caret between its sides. Backspace beside one takes the character you see, and Enter there leaves it on the half holding its text.
- A `boxed` kind (inline code) paints a chip, and its border is something you can see, so its edge gets two caret stops: inside the padding and 2px past the border. A plain ArrowLeft or ArrowRight at the edge moves the bar across the border before it moves the caret through the text (`components/blocks/text/edge-step.ts`), a click lands on the side of the border it hit, ArrowLeft into a chip from the text after it stops outside the border first, and End on a line ending in a chip lands outside. So does an arrow that brings the caret from another block to the end of a text ending in a chip. Shift, Ctrl, Alt and Meta arrows skip the stop.
- A `two-stop` kind (a plugin's `wrap()`) has the same two stops with no border to show them, so its element says when the next letter lands inside (`data-holds-caret`). Four things differ from the chip: the start of a line is outside; the caret stays outside when the line below joins on, and through a Delete; a click in the text's own box means inside; and an empty one alone on its line takes the letter, wherever the click or the arrow came in.
- A record on the caret memory (`caret/caret-memory.ts`) can say otherwise, until the caret moves:
  - a **fresh start**, outside every construct at the caret: Enter's new block (even mid-bold, so `**bo|ld**` then Enter and `X` gives `X**ld**`) and a click in the blank space past a line's end;
  - a **typed closer**, outside the construct it closed;
  - a **held space** (below), inside the construct it was typed at;
  - a **chip stop**, the side of a chip's border the bar is drawn on;
- Everything else lands on text and follows the character before the caret: a click on the text, Home, End, an arrow, a merge, a collapse. At an edge with two stops the keys pick one, and at a wrap's so does a merge, as above.
- Pending marks (§ 4.3) resolve where the next letter would land, so the chord at the end of a bold turns the bold off for that letter.
- A space can't sit right before a closer (`**two **` isn't bold, and its markers would show up again), so a space typed at a hidden closer goes past it: `a **two** `. The caret still means inside though, and the next letter takes the space back in with it, giving `a **two w**`. That's the held space (`caret/held-space.ts`), and it's what lets you type a whole bold phrase without the bold stopping after the first word.
  - A second space joins the first. A letter after it brings both in.
  - Anything that moves the caret or picks a side ends the hold: an arrow, End, a click, the construct's own chord (Mod+B in a bold). The bytes were valid the whole time, so ending it changes nothing on screen, and the next letter types outside. An arrow at a line's end can't move, so there it just ends the hold.
  - The closer typed across the space types over the hidden closer, byte by byte, and then the next letter lands outside, after the space: `a **two** ` then `**X` gives `a **two** X`.
  - Another mark's chord ends the hold too, and still arms its mark, so Mod+I after `a **two** ` then `x` gives `a **two** *x*`, the same bytes as with no space held. (Arming the italic inside the bold would mean a second place deciding where marked text lands, so it doesn't.)
  - It only happens where the markers are hidden. Source mode and the preview modes show the closer, so the space goes where you typed it.
- A typed delimiter closes itself (`delimiter-autopair.ts`, the one `beforeinput` handler every prose surface runs): the keystroke lands its twin after the caret.
  - Text typed between the twins stays there, however it arrives, even where a later run on the line turns a twin into a hidden marker.
  - The closer typed over that twin steps past it, and a closer typed by hand completes the construct. After either, the caret means outside the construct, which is how you leave a construct without a toggle.
  - A first body byte that makes the pair no construct (`$5`) drops the twin, and Backspace between the twins takes both.
  - A backtick typed right after a code span's closer lengthens that run and pairs with nothing, since a code span closes only on a run as long as its opener. A `$` after a formula still opens the next one.
  - Only the pair the auto-pair wrote has a twin, and the editor keeps a record of that pair while its bytes and the text around them stand (`auto-pair-record.ts`). Two delimiters you typed yourself, or two single tildes (which it never writes as a pair), keep both bytes when a key lands between them.

The typing position, on § 2's block (`raw`, `inlines`, `live` and `reading` as there):

```ts
// the caret sits right after 'bold': one screen position, two raw offsets
const edges = hiddenEdges(inlines, raw, live, reading);
edges.seatOffsets(11); // [11, 13]
edges.typingOffset(11, null); // 11: the 'd' before is bold, where typing lands anyway
edges.typingOffset(13, null); // 11: same answer from past the run
edges.typingOffset(11, 'outside'); // 13: a fresh start or a typed closer

// a code chip's border is a stop of its own
const chip = 'via `code` end'; // the closer is [9,10)
hiddenEdges(parseInline(chip, 0, chip.length), chip, live, reading).edgeStep(9, null, 'forward'); // 10: the bar moves past the border

// a link never extends
const link = 'see [here](https://x.example) now';
hiddenEdges(parseInline(link, 0, link.length), link, live, reading).typingOffset(9, null); // 29
```

What the resolver chooses from is the caret's screen position, not one construct's run. A hidden run's hidden neighbours name the same position, so a byte the construct's own edge would break can still land at the boundary of the run beside it. The candidates are tried in order, and a later one is asked only when the painter refuses the ones before it:

1. a chip stop the position still holds,
2. the offset the record names (`outside`), or else the one where the letter joins what the character beside the position is in,
3. the rest of the position's boundaries, nearest that offset first,
4. the caret's own offset, last.

The caret's own offset is verified like every other candidate. It comes last so every raw offset of one position falls back alike, and it only adds anything when the caret was handed an offset inside a run, which no boundary lists. Where the answer is the caret's own offset, native typing already lands it and the resolver stands down (that's the `null` above). The resolver never picks an offset inside a `never-extend` construct's bytes, whichever run of the position would have offered it.

Where nothing the position admits survives the painter, the byte-literal write stands and the delimiters it surfaces paint (§ 4.4). It takes a contrived shape to get there. In `*www.example.com***a**`, a second delimiter run downstream offers the parse another pairing, so at the emphasis opener the outside offset pairs the `*` with that later run and the inside offset kills the URL, and every candidate fails. The same opener in `*www.example.com*` alone has an answer.

### 4.3 Format toggles at a collapsed caret: pending marks

A collapsed-caret toggle (Mod+B with nothing selected) in a mode that paints no delimiter can't write an empty pair (§ 4.1), so it pends the mark instead (`caret/pending-marks.ts`): a promise held outside the document and spent by exactly one insertion, the next one in that block, however it arrives.

```ts
flipMark(null, 'strong'); // Set { 'strong' }: Mod+B, once
flipMark(new Set(['strong']), 'strong'); // null: Mod+B again, and nothing is pending

// the next typed byte spends it, wrapped or escaped depending on where the caret sits (§ 2's block)
const plain = 'Some text';
resolveMarkedInsertion(plain, 5, 'X', new Set(['strong']), parseInline(plain, 0, 9), reading);
// { raw: 'Some **X**text', caret: 8 }
resolveMarkedInsertion(raw, 9, 'X', new Set(['strong']), inlines, reading); // inside 'bold'
// { raw: 'Some **bo**X**ld** text', caret: 12 }: closed and reopened around the byte
resolveMarkedInsertion(raw, 11, 'X', new Set(['strong']), inlines, reading); // at bold's end
// { raw: 'Some **bold**X text', caret: 14 }: stepped outside instead
```

- The mark resolves against the caret's construct chain (`pending-mark-insert.ts`; the chain is every construct enclosing the caret, outermost first). A kind the chain lacks wraps the insertion; a kind it carries escapes it, by close-and-reopen or by stepping outside the construct, as above.
- The mark resolves where a letter would land (the edge resolver, § 4.2), so at `**bold**|` the bold chord takes the bold off for the next letter, whichever side of the hidden `**` the browser left the caret on. A space typed there goes outside for good: with the chord pending no held space opens (§ 4.2), so the word after it types plain too.
- The marks are one of the caret memory's insertion records, beside the pending break and the held space, so they ride the one write every insertion goes through (`caret/next-insertion.ts`): a hardware key, a soft keyboard, an autocorrect replacement, an IME commit and a paste all carry them, in a cell too. A key that moves the caret clears them, and so does a caret move that isn't a key (a click, an undo, a mode switch). A drop counts as one of those, since its text lands at the pointer and not at the caret the mark was promised to.
- Only a chord sets them. A key that empties a construct takes its format along with its delimiters (§ 4.4).
- A composition holds them from its start, like every record, and an IME cancel writes nothing, so the promise is still owed afterwards.

Over a selection the same chord writes bytes at once, in every mode. Its question is coverage rather than edge adjacency: is the selected range already covered by a construct of the chord's kind?

**Unapplying, when it is:**

- The coverage question reads past the selection's boundary whitespace. A run closes against a word and never a space, so the wrap below already left that space outside the delimiters it wrote, and the same selection that applied a mark can take it back.
- The aligned strip goes first: a construct whose delimiters line up with the selection sheds them. Otherwise the construct splits around the selection, each half keeping the construct's own delimiter run and handing a boundary space to the text beside it.
- Where runs of one kind nest, the press has to answer both directions. Every covering run is a candidate, since shedding only the inner one leaves the outer still covering the range the press just called formatted; and a strip sheds the runs of its own kind inside what it takes, since one left standing there unapplies the range only in part.
- A selection taking a construct whole is asked about the content that construct's delimiters enclose, whatever kind it is. The press means the mark on that content, so a run already covering it counts however the parse layered the two. That's what makes `***ab***` read as strong, and a link whose whole text is already marked read as marked.
- A selection lying wholly inside a run's delimiters has no content to unformat, and writes nothing (not the same bytes back with the selection collapsed).

**Applying, when it isn't:**

- A range overlapping or abutting same-format runs applies over their union, dissolving their delimiters into one construct.
- A code span sits the union out, since it holds its bytes literally and a neighbour's backtick is honest content inside a wider span.
- The bare wrap takes the selection's trimmed core, in every mode: a run opens and closes against a word, so a boundary space belongs to the text beside the delimiters, and a selection holding nothing but space writes nothing. It's the same trim the cross-block toggle applies before it asks, so the two entry paths mark the same bytes.

**What every branch obeys:**

- None may splice at an endpoint strictly inside another construct's bytes, where a stranded delimiter would re-pair against whatever run the parse finds next.
- Past that, the branches rewriting bytes the user never selected verify before writing, whatever the mode paints: the rendered content unchanged, and the selection's coverage actually flipped. A press whose candidates all fail writes nothing.
- Two branches keep the mode fork and write their literal reading where the delimiters paint, so the reader can see and fix them: the aligned strip (which touches nothing outside the selection, and stands down where a second run of its kind covers it) and the bare wrap (applying to a range no run touches, by wrapping it). Where nothing paints, both take § 2's discipline, the wrap with the coverage check on top. The trim is outside this fork: the space moves out of the run whoever is looking.

### 4.4 Cutting a construct open: splits and destructive presses

What happens to delimiters an edit cuts through or empties. Splits first:

```ts
// stores: where each half lands (§ 4.5 says what a store is). The first half stays in the block's own
// slot and the second goes in after it, so here both read as top-level paragraphs.
const node = parse('Some **bold** text\n').children[0];
rebalanceLiveSplit(node, 9, 'Some **bo\n', 'ld** text\n', stores);
// { firstRaw: 'Some **bo**\n', secondRaw: '**ld** text\n' }: closed before the cut, reopened after

const link = parse('see [here](https://x.example) now\n').children[0];
rebalanceLiveSplit(link, 6, 'see [h\n', 'ere](https://x.example) now\n', stores);
// { firstRaw: 'see [h](https://x.example)\n', secondRaw: '[ere](https://x.example) now\n' }

const auto = parse('see <https://x.example> now\n').children[0];
rebalanceLiveSplit(auto, 8, 'see <htt\n', 'ps://x.example> now\n', stores);
// { firstRaw: 'see \n', secondRaw: '<https://x.example> now\n' }: the cut moved to the nearer edge

const image = parse('a ![alt](i.png) b\n').children[0];
rebalanceLiveSplit(image, 5, 'a ![a\n', 'lt](i.png) b\n', stores); // null: a plain kind, so the literal cut stands
```

- Enter inside a `close-and-reopen` construct closes it before the cut and reopens it after, innermost first, so neither half strands a run, and a split link carries its destination into both halves (`core/inline/live-edit/live-split.ts`). A `plain` kind with content declines, and the byte-literal cut stands.
- Each half has to re-parse to one prose block that a reload of the file would keep, read where it lands: whitespace-only halves are refused, a boundary space may move outside the runs, and only terminal whitespace the screen never painted may drop. So in a to-do item, a `# **bo**` half above the cut is read behind the checkbox, where it stays text (not a heading), just as it was before the cut.
- In a list item the second half becomes the first line of a new item, and that item takes the marker its bytes read as. `- **bo ld**` cut after `bo` writes `- **bo**` and `-  **ld**`: the space stays (live drops only what it never showed), the new item's marker is `-  `, and the tree matches a reload. Source mode does the same with `- a b` cut after `a`.
- A `whole` kind (autolink, escape) has no interior for a cut to land in at all. Two halves of a URL are not two URLs, and half an escape is a literal backslash, so the cut moves to its nearer edge and one half takes the construct whole, every byte kept (which is what rules out the alternative, dropping the delimiter pair). A hard break is `plain`: its moved cut doesn't parse back, so there the literal cut stands.
- Enter in a wrap's text leaves the wrap with the first half and the rest plain. At either end of the text, and in an empty one, it stays whole. A paste of several blocks into the text splits it the same way.
- A side left with no content takes the whole construct rather than a pair enclosing nothing.

Then the destructive presses (`live` as in § 2; `store` says where the block keeps its bytes, see § 4.5):

```ts
const press = (display: string, caret: number, direction: 'backward' | 'forward') =>
	resolveEdgeDeletion({
		display,
		asWritten: (text) => text + '\n', // the block's own line ending, which its write adds
		content: { start: 0, end: display.length },
		caret,
		direction,
		screen: live,
		inlines: parseInline(display, 0, display.length),
		store
	});

press('Some **bold** text', 13, 'backward'); // { raw: 'Some **bol** text', caret: 10 }: the content byte, never the run
press('Some **bold** text', 5, 'forward'); // { raw: 'Some **old** text', caret: 5 }
press('Some **b** text', 10, 'backward'); // { raw: 'Some  text', caret: 5 }: the cut emptied the pair, so the pair went too
press('Some **bold** text', 9, 'backward'); // null: no hidden run beside the cut, so the press takes one plain character
```

- A destructive key at a hidden run takes the adjacent content character, never an invisible delimiter byte, plus every delimiter the cut leaves enclosing nothing (`autoUnwrapOnEmpty`, `construct-edge-delete.ts`). The key and a soft keyboard both get there at `beforeinput`, through `edge-policy-dispatch.ts` :: `deleteAtCaret`.
- Beside an empty wrap, Backspace or Delete marks it and takes nothing (`components/blocks/wrap/wrap-edge.ts`). The next one takes it, an undo step of its own. A letter typed in between goes inside.
- A press that empties a construct leaves nothing pending, so the next letter types plain, as it does after selecting the text and deleting it. A chord right after turns the format on, as at any caret.
- An autolink's text is its URL, so a key in it takes one character like in any word. In the angle form the brackets are the hidden runs: Backspace before the hidden `>` takes the URL's last letter. A cut that would unmake the autolink (`<ab:>` less its colon is `<ab>`, an HTML tag) takes it whole instead, the way a split does. A cut in the middle of the URL touches no hidden run, so it's a plain one-character delete, and if it unmakes the link the brackets show up, which you can see and undo. The two answers differ on purpose: at the edge the most a take-whole can lose is the scheme left over, while in the middle it'd be the whole URL on one keypress, so there the brackets show instead.
- A press this rule owns but can't rewrite soundly takes nothing, since the browser's version would paint the markers.
- The candidate is read back with the block's own line ending, and an empty last line stays the block's own line (`core/inline/live-edit/read-back.ts`), even though a reload would read it as a blank line after the block. That's the line Shift+Enter, a letter and a Backspace leave behind: the screen draws `abc def` and an empty line under it, so the check has to see a break there too, not a stray backslash, or it'd refuse every cut. The write itself drops the break's bytes, since a reload would read them as a backslash, and leaves the line open the way Shift+Enter left it: the next letter writes the break again, and moving off the line drops it.
- Chrome that paints (§ 4.1) isn't a hidden run, so the branch declines the block outright rather than reading its own bytes as unseen.
- A block's own hidden structure gets the same first claim: `contentStart: { range, backspace: 'demote-first' }` in a kind's registration makes Backspace at a heading's content start give up its markers (the `## ` and any closing `#` run, or the underline) before any merge. That's the first press a user can aim at markers they can't see.

The fallback these rules share is § 2's. A split, a join or a typed byte whose candidates all fail writes the byte-literal edit, and the delimiters it surfaces paint, so the user sees what happened and can undo it: a `plain` construct's split, a `close-and-reopen` split with no sound candidate (a code span whose reopened fence would touch a backtick), a construct painting chrome, a join the cleaner declines, and a typed byte whose whole screen position rebinds the parse (§ 4.2).

### 4.5 Joins clean up where they meet

Every destructive join crosses one call, `cleanJoinedRaw` in `tree-operations/leaf-range.ts`, the only caller of the join rewrite (`core/inline/live-edit/live-join.ts`). It does what a word processor does with a cut through bold: the half you kept stays bold. So the cleanup:

- closes a format run the cut went through on the half before the cut, and reopens it on the half after, the same close-and-reopen Enter does (`core/inline/live-edit/close-reopen.ts`). A half that keeps none of the run's text takes none of its delimiters, since live never writes a pair around nothing;
- drops the closer/opener chain a join brings back to back around nothing, which is the split's inverse. Matching runs from the outside in stay one run, so cutting the middle out of one bold word leaves one bold word;
- puts back a plugin's marker side the cut took when it kept the side's partner, so the half you kept keeps its pair (Marker pairs, below);
- drops a survivor that's only whitespace, which would reparse as a blank line.

```ts
// Backspace between the two halves § 4.4 made, both at the top of `doc`
const doc = parse('Some **bo**\n\n**ld** text\n');
const [first, second] = doc.children;
const join = (reading: Reading) => ({
	mergedRaw: 'Some **bo****ld** text\n',
	seam: 11,
	start: { node: first, offset: 11 },
	end: { node: second, offset: 0 },
	typed: '',
	removes: true,
	store: storedAsAt(doc, [0], reading) // where the joined bytes land: the first block's slot
});
cleanJoinedRaw(join(liveReading)); // { raw: 'Some **bold** text\n', seam: 9 }: the split's inverse
cleanJoinedRaw(join(sourceReading)); // { raw: 'Some **bo****ld** text\n', seam: 11 }: the literal join, as in every other mode

// a range delete inside one block: 'Some **bold** text' with 'ld** text' selected
const one = parse('Some **bold** text\n');
const node = one.children[0];
const gone = (from: number, to: number, mergedRaw: string) => ({
	mergedRaw,
	seam: from,
	start: { node, offset: from },
	end: { node, offset: to },
	typed: '',
	removes: true,
	store: storedAsAt(one, [0], liveReading)
});
cleanJoinedRaw(gone(9, 18, 'Some **bo\n')); // { raw: 'Some **bo**\n', seam: 9, seamEnd: 11 }: the bold closes where the cut began
cleanJoinedRaw(gone(7, 11, 'Some **** text\n')); // { raw: 'Some  text\n', seam: 5 }: 'bold' selected, and the emptied pair goes with it
```

How the join reads its bytes:

- The join carries a store (`src/lib/tree-operations/stored-as.ts`: `storedAsAt` from the document and the path of the block the bytes land in, or `storedAsIn` from a parent and child index the caller already has, which is what the merge does). It holds the editor's `Reading` (`liveReading` and `sourceReading` above stand for one in each mode), and the cleanup runs only where that reading says the caret's block hides its delimiters.
- The store is also how the check reads a candidate: where it'll actually be stored, through `src/lib/core/inline/live-edit/read-back.ts` :: `readBack`. A list item's first line reads behind its marker (and its checkbox, for a to-do), and a table cell's text reads as text, never as a heading or a list. A leading space the list marker takes on reload still counts as shown, since it draws as the marker's width, so the cut stands and the tree takes the wider marker, same as a reload would.
- The cleanup verifies like every live rewrite (§ 2), and where the verification fails the literal join stands. A reading that keeps the runs has one more question to pass: every character it keeps shows in the marks it had (G1.91 in `invariants/runtime.md`). A reading that drops runs may take a mark off a character, never put one on, since a dropped run can leave a later one free to pair over kept text. A URL the joined text now reads as is the text's own reading, so it doesn't stop the drop. Where the literal join would mark kept text too, the drop stands anyway: it marks no more and shows no stranded runs. § 4.1's residue rule is the last question.
- The readings go least destructive first. The run's own bytes, then the same with a boundary space moved outside the run (a run can't close against a space), then the run in the bytes a format chord writes for it, since `__bo__d` can't close mid-word and `**bo**d` can. If none of those reads back right (prob a closer that would touch a run of its own character: cut ` c` out of `~~a ~b~ c~~` and the strikethrough would have to close as `~b~~~`), the runs the cut stranded go instead, the format with them, and the text stays clean. Among the readings that pass, the one leaving the least residue wins, and then the earliest.
- `seam` is where the caret lands and typed text goes: before a closer the cleanup wrote, so the next letter is still bold, but past a space it moved outside the run, since that's where your cut began. `seamEnd` is where the other side's bytes now start, past the closer, so the bytes a drag carries off end with the closer they keep.

What arrives here:

- Backspace merges, a Delete merge (a Delete at a hidden run inside one block is § 4.4's press instead), range deletes, typing over a selection, cut, a drag's cut and the bytes the drag carries off, what a copy or a cut puts on the clipboard, a paste or an IME composition over a selection, the removal a line break over a selection makes first, a widget or a decoration taken out whole, and anything a popover or an inline menu writes over a range (an image's Remove button, a link card's edit, a menu pick).
- Inside one block they're all one function, `tree-operations/leaf-range.ts` :: `replaceRangeInLeaf`, which re-expresses the edit as a join of what survives on either side with the new text between them. A range removal writes through it too inside one block (by way of `replaceDrawnRange`), and across blocks it joins the two halves the way a merge does, through `replaceRangeInLeaf`'s sibling in the same file, `joinLeaves`.
- A selection you drew (typed over by a key or a composition, pasted over, cut, a drag's cut, the removal a line break makes first) comes in through `replaceDrawnRange` in the same file, which adds one rule and hands everything else to `replaceRangeInLeaf`. The rule is for a selection over the block's whole text (Ctrl+A, a triple click, Shift+Home from the end): it edits what you see, so a heading's `#` and a bold around all of it stay when you type or paste over it, wherever the selection's ends fell. Delete it, or type a space over it, and you get a paragraph holding what you typed, since no block's text starts with a space. A title row is the exception: it keeps its `:::tip `, since its container makes it a title and no paragraph can stand there, and a copy, a cut or a drag of that selection carries the title alone (`tree-operations/leaf-range.ts` :: `drawnSpan`). A key or a composition over a selection never keeps the browser's own edit either: the browser edits the selection as the DOM holds it, and an end of that can sit on either side of a hidden `[`, so the editor writes the bytes itself (G1.168).
- The range a browser edit rewrites comes off the event (a drag's, a spellcheck replacement's), and every editable prose surface takes that branch rather than keeping its own list of input types. A word or line delete at a caret doesn't ask the event: the editor names the span itself, a word read the way the screen shows it (a hidden marker is no word of its own, a widget is one character), and sends it through `replaceDrawnRange` as if you'd selected it. So a word delete leaves what selecting the same text and pressing Delete leaves, with two exceptions: right beside a widget it does what Backspace does there, and it never takes a wrap, only the text in it. A double-click reads its word off the same text with the same word boundaries, so double-clicking the `b` of `a**b**c` selects `abc` (the delete then adds its own reach, like the spaces between the caret and the word), and a word key (Ctrl+Arrow, Option+Arrow on a Mac) lands where the delete ends. The boundaries are cut the same on every engine, which the engines' own segmenters don't manage: a full stop or a colon between two letters always ends a word (`foo.bar` is three stops, where Firefox and WebKit would make it one), and a word is any run holding a letter or a digit (Firefox calls some Japanese words punctuation).

What the join writes, and where:

- A block holding structure past its content (a setext heading's underline, an ATX heading's closing `#` run) takes the joined text at its content end in every mode, so the structure stays under it instead of being joined into view, and the block joined into it brings none of its own (`tree-operations/structural-suffix.ts` :: `joinKeepingSuffix`). Live draws that structure as a hidden marker, so before `replaceRangeInLeaf` joins anything it moves an end of a range you drew that sits past the block's text back to where the text ends, and an end inside a surrogate pair back off it. A caret with nothing selected stays put, though: after you type a heading's closing `#` run, the next key lands past it, where your caret is.
- Text the gesture writes at the join (a selection typed over, pasted over or composed over, a spellcheck replacement, all inside one block) rides into the join's verification rather than being spliced in past it. It takes the format of the character before it, like any typed letter (§ 4.2): inside a bold the cut closed, and outside a link, which never grows at its edge. Select `bold` in the last example and type or paste `x`, and you get `**x**`, since the `x` fills the run back in. A finger's selection inside one block takes the same write, so typing over it leaves what typing over the browser's leaves. Across blocks, a key's text lands where a one-line paste of it would.
- Text that brings runs of its own (a drag's moved text, a paste of something copied in live mode) lands the same way at a caret: as written where that reads right (a link nested in a bold reads fine), else the run it lands in closes before it and reopens after, and runs that meet stay one. `Some **bo|**d` takes `**ld** an` as `Some **bold** and`.
- A pasted text's last line ending goes in after the text, past a run the text ends in, which closes before it: pasting `x⏎` over `b` in `**ab**` gives `**ax**` with an empty line under it, and the caret waits on that line.
- A paste that brings whole blocks cuts the block as a split does. A run the cut falls inside closes on the half above and reopens on the half below, and the last pasted paragraph lands inside the reopened run: `a **bo|ld** z` takes `one⏎⏎two` as `a **boone**` over `**twold** z`.

Links:

- A link's text types the way Google Docs does it (Daniel checked, so this one's his ruling). A selection inside the text that touches neither end, typed over, stays linked, since the cut keeps link text on both sides. One touching either end gives text that isn't linked: replace all of it and the link goes, replace part of it and the rest keeps its destination. With `see [here](u) now`, typing `X` over `he` writes `see X[re](u) now`.
- A reference whose label is its own text (`[foo]`, `[foo][]`) would lose its definition the moment its text changed, so any live edit of that text spells it in full first: `[foo]` typed into gives `[foZo][foo]`, and the definition stays as written. A keystroke at a caret doesn't come through here, so the block's text write does the same for it (`core/inline/link-source-bytes.ts` :: `spellReferenceLabels`).

Wraps (a plugin's `wrap()`, a construct with data in its hidden sides):

- A range over all of a wrap's text and anything shown beyond it takes the wrap. So does deleting or cutting everything the block shows. Any other range is cut at the wrap's edges and each part is its own edit, the text inside a leaf of its own, so no cut can reach a side (`components/blocks/wrap/wrap-ranges.ts`).
- Typed text goes in the first of those parts: over exactly the text it stays in the wrap, over the text and more it stands where the wrap was. A block that is all one wrap keeps it when typed over, the way it keeps a bold.
- A piece that leaves the wrap behind carries its text alone, so a word cut from a wrap and pasted back is one wrap, not two. What other apps get of a whole one is the wrap's own to say (`docs/design/selection.md` § The paste pipeline).
- A wrap can't hold another of its kind. One that a paste, a drop or `insertMarkdown` lands among another's words comes in as its words, and one landing at either end of them, or in an empty one, stands beside it whole. A table cell takes a wrap that copies as its content as that content, in every mode (`components/blocks/table/table-cell-paste.ts`).

Marker pairs (a plugin's `markerPair()`, two hidden sides around ordinary text):

- A cut that takes one side and keeps its partner writes the side back where the cut began: delete `xt{<<c} ` from `a {>>c}text{<<c} z` and you get `a {>>c}te{<<c}z`. A cut that takes both sides takes the pair. Inside one block a side whose partner the block doesn't hold goes back too, since the partner may stand in another block: a word delete across one end of a comment over two paragraphs keeps that end. Sides pair by the pair's `key`, else by nesting order, and nowhere but here (G4.366 in `invariants/scans.md`).
- A side at the cut's own screen position was never taken, whichever side of its hidden bytes the selection's end fell (§ 4.2), so deleting exactly `text` leaves `{>>c}{<<c}`. A letter typed over a range that crosses a side lands inside the pair, where one typed at the side would; over a range that only stops at a side it stays on the range's side of it, since the text it replaces was outside. A range that takes a block's whole text is the exception (a triple click then a cut, a range across two blocks that starts at one's first byte): it takes the sides at its edges, the way it takes a bold around all of it.
- A copy, a cut or a drag carries a pair only with both its sides, and never a side the removal writes back, so a cut inside one block, pasted back, never leaves two of a side. An end of a range across two blocks takes the sides at the edge it runs on past, as the join does.
- Only a removal writes a side. Text that lands with runs of its own (a paste of bold text) moves bytes aside and puts them back, which is why a join says whether its bytes leave the document (`JoinSeam.removes`).
- The limits: the cleanup sees one block, or the two a range joins, and what a range carries off is read a block at a time. Across two joined blocks a side whose partner is in neither goes with the cut. Inside one block it stays, so a side with no partner anywhere can't be deleted there, and a range into a table (which cuts its paragraph alone) leaves a lone side when the table held the partner. An end of a cut across two blocks carries a side the join put back, so that side is in the document and on the clipboard. Where no reading verifies, the literal join stands and takes the side. `test/plugins/inline/marker-pair-conservation.property.test.ts` holds a cut, a drag and a paste back to the sides there were before, those two shapes aside.

### 4.6 The link card

Live paints no destination, so the card is the only way to read or rewrite one.

- The focus model: a plain click on a link opens the card beside a caret that stays the document's, unless the host's `linkClick: 'plain'` makes that click follow the link. Keyboard entry (Mod+K with the caret inside a link, or a selection lying wholly inside one, or the right-click menu's "Edit link" row, which runs the same command) opens it with focus trapped in the URL field. The two differ on a live selection because only one of them was asked for: an unsought click mustn't interrupt a drag, while the chord has already resolved the selection against the construct it opens, so those bytes are the card's own.
- An autolink (a bare `https://...` or `<https://...>`) opens the same card, its URL in both fields, since its text is its URL. A new URL with the text left alone rewrites the autolink in its own form, spelled the way it was (an email still leaves out its `mailto:`), or in brackets where no autolink can hold that URL. A new text turns it into `[text](url)`. A bare URL hides no markers, so there's nothing for the caret to reveal.
- The card holds the link's text above its URL, like Google Docs' does. The text field is read-only when the text has formatting or code in it, since editing those markers as plain text would break the link. A new text keeps a reference's destination: `[t][ref]` keeps its label, and `[t]` or `[t][]` becomes `[new][t]` (a byte change you'll see in source mode). Creating a link over a selection starts the field from what you selected.
- An edit commits one undoable step, text and URL together, when you press Enter or click anywhere outside the card (Escape throws it away, same as the image's alt field). It goes through the one module allowed to write link bytes (`core/inline/link-source-bytes.ts`). A new text gets its own check there, since the URL write's check refuses any change you can see: the bytes must read back as one link, no wider, showing exactly what you typed. The card addresses its link by path plus construct start and re-resolves after every commit, since a commit rebuilds the inline DOM.
- A toolbar button for the chord paints pressed from that same construct, and pressing it enters that link. Like the card, that pressed state only exists in live mode.

Scenarios: `src/lib/e2e/requirements/presentation/live-link-card.md`, and the text field's in `live-link-card-text.md` beside it.

### 4.7 The code rail

Like the link card, the rail is a way into something live hides, here the one hidden run a caret can't reach at all. A fence line can't take a caret once the block has content, so the rail is the way into its info string (the text after the opening ` ``` `, usually a language name), and the place for whatever affordances a host earns by installing a hook.

- It sits at the code box's top-right, outside the walk container, shows on hover or while the caret is inside, and in reading mode its language button still renders but opens nothing.
- The language button opens a picker over the languages the editor's highlighters list; Enter or a pick writes the info span alone through the content write every gesture uses, as one isolated undo entry. Every arrival in a fence with no body line completes it to opener, empty body line and closer. On its first focus a fence with no language and no body opens the picker itself, unless the caret stepped in from a neighbour (edge affinity records the arrival), since a picker taking focus there would trap a keyboard walk, or a removal's landing put the caret there (caret memory records that too), since that is an edit, not someone writing a new fence.
- Copy writes the fence body to the clipboard; a run button and an overflow menu appear only for a host that installed `onRunCode` or `codeMenuItems`, and neither touches a byte.

Scenarios: `src/lib/e2e/requirements/blocks/code/language-chip.md`.

### 4.8 What the hidden markers would have explained

Some keystrokes change what a block is, and in source mode the markers on screen say why: a tab at the start of a line makes indented code, `# ` makes a heading. With the markers hidden, all the reader sees is a new font. So a typed keystroke that turns its block into another kind names the new kind at the block's top-right corner for about a second, a dimmed label that fades, and the editor's screen-reader announcer says the same name once. The name is the block's accessible name ("Heading level 2"), the one its editable surface's label carries.

- Only typed text cues, in any editable block. Tab counts, since the key types its own character, and so does a key the editor writes for you (the auto-pair's partner, a byte placed at a hidden run); a command, a paste or a menu pick already named what it made.
- Source mode shows the markers, so it cues nothing, and reading mode can't type.
- A bare `#` still paints as the paragraph it was (the `#tag` rule), so nothing cues until the space lands.
- The fade's end removes the label, so no timer runs. `src/lib/components/kind-cue.svelte.ts` holds the comparison.

Scenarios: `src/lib/e2e/requirements/presentation/presentation-live-kind-cue.md`.

A hard break looks like it has the same problem. Its backslash hides, and two trailing spaces are blank in any mode, so the next line just starts under the previous one inside the same paragraph. Except that's what a line break looks like in every editor that doesn't show you its markup, so live mode leaves it alone. Wherever markers are hidden, a hard break is just a line break. Whether a break is soft or hard only matters to whatever renders the Markdown later, and source mode shows you which one you've got. Same for the empty line Shift+Enter opens at the end of a block: it's an empty line with the caret on it, like in Google Docs (the break's bytes wait for the next character, `editor.md` § Shift+Enter at the end of a block).

Source mode keeps one mark, for the trailing-space form. Its bytes are on screen there but blank, so the stylesheet draws a dimmed `↵` after them, as generated content on a wrapper around the spaces that holds no text of its own (the caret walk, a selection and a copy read only the bytes). A backslash shows itself in source mode, so it gets nothing, and reading mode draws nothing at all.

Scenarios: `src/lib/e2e/requirements/presentation/presentation-live-hard-break.md`.

## 5. What does not change

- Copy yields the source bytes, with one live tweak: a format run the selection cuts through comes along closed at its edges, the bytes a cut there would take (`tree-operations/leaf-range.ts` :: `bytesLeavingLeaf`). So `ld an` out of `**bold** and` copies as `**ld** an`, and pasting it back gives you the bold back. Reading mode is the real exception: there a copy writes what the browser's selection shows, hidden markers left out.
- Search matches the source bytes, so a query crossing a construct boundary misses what the screen appears to show.
- The caret lands only where the DOM walk can land it: hidden runs are unreachable, so a block's extremes are the offsets a caret can reach, not its raw ends, and the position after a body's final newline, on a hidden closer's line, is outside them too unless a caret anchor paints that line (`browser/offsets.ts`).
- Bytes change only where a rule above says so. A gesture that strands nothing writes exactly what source mode writes, except at § 4.1's painted content-empty chrome, where a block's own structural gate follows the mode and the two modes diverge.
- Undo granularity is the document's wherever a rendered block reveals its source for editing (block math, a painted code source): a burst of typing there comes back in one press, batched on the same pause the document batches on, and the whole reveal still commits as one document entry on blur.
- Keystroke latency is a gated perf axis, with live rows beside their source twins (`performance.md`).
