# Decorations

Part of the [plugin guide](../plugin-guide.md).

Everything so far teaches the editor content you **own**: a block type, its grammar, its drawing. A decoration is the other half of the story, for annotating content you **don't own**. Highlight every occurrence of a word, ghost-complete a sentence, fold a range, badge a heading. Decorations are view-only: they never enter the document, never change `doc.text`, and never touch undo.

A plugin value paints with `paint(block)`, up next.

## Paint from a plugin value

`paint(block)` sits in your contribution beside `commands` and the rest. The editor calls it for each block of text it has on screen (a paragraph, a heading, a table cell, the paragraph inside a list item) and keeps the answer while that block's bytes stay the same, so typing in a paragraph asks that paragraph again and nothing else. A block off screen isn't asked until it scrolls in. A paint that reads other blocks (footnote numbers) says so with `paintDepends` and gets what it read as `paint`'s second argument: [the document recipe](reading-the-document.md).

```ts
import { definePlugin, type MarkAt, type Paint } from '@voithos-labs/aragonite/plugin';

// One function for every mark, so a mark painted again comes out the same.
const hover = (at: MarkAt | null) => (at ? popup.show(at.range, at.anchor) : popup.pointerLeft());

export const shouty = definePlugin({
	name: 'shouty',
	version: '1.0.0',
	editor: '^0.12.0',
	contributes: () => ({
		paint(block) {
			const marks: Paint[] = [];
			for (const m of block.text.matchAll(/\b[A-Z]{4,}\b/g)) {
				const from = block.byteAt(m.index);
				marks.push({ type: 'mark', from, to: from + m[0].length, class: 'shouting', hover });
			}
			return marks;
		}
	})
});
```

Every position is a document byte. `block.byteAt(i)` turns an offset into `block.text` into one and `block.offsetAt(byte)` goes back. Do the mapping per character rather than adding `block.from`: in a quote, the `> ` markers between the block's lines aren't its text, so `block.from + i` drifts from the second line on. A widget at the end of a line goes at its line break's first byte, `block.byteAt(i)` with `i` where the line's text stops: where a break closes the block, `block.to` is past it, so paint there is left out.

| `type` | Fields | What it draws |
| --- | --- | --- |
| `mark` | `from`, `to`, `class`, `attrs?`, `hover?`, `activate?`, `click?` | Your class behind the text from `from` to `to`, one rect per line |
| `widget` | `at`, `view`, `side?`, `data?` | A view between two characters, taking no bytes, drawn after `at` unless `side` is `'before'` |
| `replace` | `from`, `to`, `view?`, `class?`, `data?` | A view, or an empty span with your `class`, standing in for the bytes, which stay in the document |
| `block` | `class?`, `attrs?`, `badge?`, `data?` | Classes and attributes on the block's own element, and a badge view ahead of it |

A view is a `PluginView` that gets `{ paint }`, the paint it came from, so put what it shows in `data`. `svelteView`, `reactView` and `vueView` make one from a component, the same as for any widget, and that's the only place React or Vue shows up: `paint` itself is a plain function. Widgets and replaces land only in prose. Paint that can't land (outside the block's text, past its line ending, on a quote's marker) is left out, with one dev warning per problem.

A block holding other blocks (a list, a quote, a table row, a list item with text in it) never reaches `paint`, since its children get asked about their own text. To class one or give it a badge, add `paintContainer(block)` beside `paint`. It's asked the same way and hands back `block` paint only. Its `text` holds every child's text and its `children` every child, so tell it apart by its type rather than reading either (a 25,000-item list has a lot of both):

```ts
paintContainer(block) {
	return block.is(builtin.blocks.blockquote) ? [{ type: 'block', class: 'quoted' }] : [];
}
```

When something other than the block's bytes changes what you'd paint (an answer arrived, an option flipped), ask again with `editor.repaint(blocks)` from your `setup(editor)`, or `editor.repaint()` for every block on screen. A block that left the document is skipped. The first blocks are asked before `setup` runs, so keep what `paint` reads in the closure `contributes` returns, and call `repaint()` from `setup` if it fills that in. Say your dictionary answers late, with the byte the word it checked starts at:

```ts
setup(editor) {
	return dictionary.onAnswer((at) => {
		const block = editor.blockAt(at);
		if (block) editor.repaint([block]);
	});
}
```

A mark's handlers each get a `MarkAt`: `range`, the mark's bytes in the document as the handler runs, `anchor`, the rect the pointer or the caret is on, `rects`, every rect the mark paints, and `handler`, which handler it was handed to. Hand a hover's `at` to `editor.openRows` and the rows it opens leave Enter and the arrows to the caret, since nobody asked for them. `hover`, `activate` and `click` work as in [Interactive marks](#interactive-marks-click-hover-and-the-keyboard) below. Hand the same function over each time you paint: a fresh closure makes every mark look new, and the editor measures it again.

A paint that throws keeps the block's last paint and reports a `PluginError` once, with `doing: 'paint'`, until the block changes or you repaint.

## Interactive marks: click, hover and the keyboard

A mark answers the user through three optional handlers, each handed a `MarkAt`:

| Handler | Runs when | Its `MarkAt` |
| --- | --- | --- |
| `click(at, event)` | the mark is clicked, before the caret lands | `anchor`: the rect clicked |
| `hover(at)` | the pointer enters the mark, then once more with `null` when the hover's over | `anchor`: the rect the pointer came in through |
| `activate(at)` | the `decorations.activateAtCaret` command runs with the caret in the mark | `anchor`: the mark's rect on the caret's line |

The two pointer handlers differ in one way. A mark with `click` takes the click: your handler runs first, then the caret lands where you clicked, unless the handler calls `event.preventDefault()`, which keeps it where it was. A mark with only `hover` or `activate` lets every click, drag and double-click through to the text under it, so a defined word still edits like any other word (and keeps the text cursor). The editor works out the hover from where the pointer is, and it skips that work when no hover mark is on screen.

Here's a glossary: hover a term for its definition, or reach the same popup from the keyboard. `popup` and `findTerms` are yours; the editor never sees them.

```ts
import { definePlugin, type MarkAt } from '@voithos-labs/aragonite/plugin';

const show = (at: MarkAt | null) => (at ? popup.show(at.range, at.anchor) : popup.pointerLeft());
const open = (at: MarkAt) => popup.show(at.range, at.anchor);

export const glossary = definePlugin({
	name: 'glossary',
	version: '1.0.0',
	editor: '^0.12.0',
	contributes: () => ({
		paint: (block) =>
			findTerms(block.text).map(({ start, end }) => ({
				type: 'mark',
				from: block.byteAt(start),
				to: block.byteAt(end - 1) + 1,
				class: 'glossary-term',
				hover: show,
				activate: open
			}))
	})
});

// pointer onto "aragonite":
//   show({ range: { from: 212, to: 221 }, anchor: DOMRect { x: 212, y: 388, width: 71, height: 20 }, rects: [that rect] })
// pointer off it:
//   show(null)
```

What you can count on:

- **One hover per mark.** A mark that wraps paints one rect per line, and moving between them (across the gap between the lines too) fires nothing. `anchor` is the rect the pointer came in through, and `rects` is all of them.
- **Every hover ends exactly once.** The pointer leaving, your paint dropping the mark, its block scrolling out of the rendered range, a new document, the editor unmounting: whichever happens first sends the `null`, and nothing sends a second.
- **`null` means the hover's over, nothing more.** Moving onto your popup counts as leaving too, even where the popup covers another mark, and so does moving onto a menu the editor opens over the text. Whether the popup closes is your call; the usual move is a short grace period so the pointer can travel onto it, and the editor won't time that for you.
- **Only a mouse, or a pen held above the screen, hovers.** A touch never does, and moving with a button down (dragging a selection, say) ends the hover and starts none until the button's up. A plain click leaves the hover alone.
- **Restyling keeps the hover.** A hover belongs to your plugin, the mark's block and its range, not its class, so a repaint that adds a `glossary-term-hovered` class doesn't end and restart it. Move the range and it's a new mark (which it is, really).
- **Throws stay contained.** A handler that throws is reported as your plugin's `PluginError` (`doing: 'hover'`, `'activate'` or `'click'`), and the editor carries on.

When marks overlap, the shortest range wins, then the plugin listed first, then the earlier mark in its answer. The pointer follows the same rule, for hovers and clicks alike.

The keyboard's way in is one command instead of a tab stop per mark. `decorations.activateAtCaret` runs the `activate` of the mark under the caret (a caret on either edge counts, and over a selection it's the end you're extending). It ships with no chord. A host binds one through its `keybindings` prop (`{ chord: 'Alt+Enter', command: 'decorations.activateAtCaret' }`), and a plugin that wants its own key wraps it in a command:

```ts
command({
	id: 'lookup',
	title: 'Look up the word',
	chord: 'Alt+L',
	when: (editor) => editor.can('decorations.activateAtCaret'),
	run: (editor) => editor.run('decorations.activateAtCaret')
});
```

The built-in id answers like any other command, which is handy for a host's own button:

```ts
editor.can('decorations.activateAtCaret'); // false: no mark with activate under the caret
editor.run('decorations.activateAtCaret'); // true: the mark's activate ran
```

Off every such mark, `run` answers false as well and runs nothing.
