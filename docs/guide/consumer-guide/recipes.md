# Recipes

Part of the [consumer guide](../consumer-guide.md). Worked examples built from the public calls (mostly [screen geometry](../consumer-guide.md#screen-geometry) and [the selection events](../consumer-guide.md#events)), plus one for rewriting a whole document at once.

## Recipe: navigating to a block

`select(block.from)` is the navigation call: jump to a heading, an outline entry, a cross-reference target. It lands the caret at the block's start and scrolls it into view. `view.reveal(block, { align })` is the same reveal-and-scroll without landing the caret, for moving the viewport without moving the selection (the built-in search does exactly that). Four things to know:

- **It mounts first.** A block virtual rendering has unmounted has no element to scroll to, so the call mounts it and then scrolls.
- **The boolean is honest.** It resolves only after the position settles, so `true` means the block is genuinely in view, not merely that the call ran. `reveal` opens a closed `<details>` on the way first, as one undoable edit; `select` leaves it closed and puts the caret at the end of its title row, so reveal first when the target sits inside one. In reading mode a section that shows closed can't be opened, so the target can't mount, and `reveal` resolves `false`.
- **`reveal` holds the block where it put it.** The default `'nearest'` scrolls only as far as it has to (not at all for a block already on screen), `'center'` puts it mid-viewport and `'start'` at the top. The block then stays right where it landed while stuff above it changes (an image finishing loading, or another writer's edit landing, say), until the user presses a key, clicks or turns the wheel in the editor's scroll container, or the next reveal or caret scroll takes over.
- **Land the caret if a user asked to go there.** A navigation affordance that only scrolls leaves focus on whatever the user clicked, where the editor's chords don't reach: an undo typed right after the jump does nothing. In reading mode there's no caret to place, so `select` gives the block focus instead, and Tab carries on from there. That block becomes the editor's tab stop, too.

Finding the block in the first place: `editor.doc.walk()` visits every block, parents first, so a heading inside a blockquote or a list is reachable too:

```ts
const headings = [...editor.doc.walk()].filter(
	(block) => block.type.name === 'heading' || block.type.name === 'setextHeading'
);
await editor.select(headings[2].from); // true: in view, the caret at its start
```

The bundled toc plugin does exactly that walk over its live document, and clicking one of its entries lands the caret on its heading.

## Recipe: a selection toolbar

The editor ships one: a popover that opens beside a prose selection with the marks, the link, a heading picker, inline code and copy, on by default and off with `selectionToolbar={false}` (a finger's selection on a touch screen keeps a small Cut, Copy and Paste bar even then, since the editor replaced the phone's own menu). It's built on the public calls below and nothing else, so this recipe is also how to replace it with your own. Nine steps, and the anchoring ones have a snippet after the list:

1. **Listen for `selection`.** A `null` selection or an empty one hides the bar.
2. **Anchor to the selection's start.** `from` is the earlier end whichever way the drag went, so a backward drag anchors exactly like a forward one.
3. **Measure with `view.boxesOf({ from, to })`.** It answers one box per visual line the range crosses, the first line first; place the bar above the first box's top-left. A selection across blocks measures the same way.
4. **Leave table cells out.** While cells are selected, `cells` is set; hide the bar there, as the snippet below does, or offer table actions of your own.
5. **Re-anchor on the next `selection` event, not on scroll.** Boxes are viewport-space snapshots; a `position: fixed` bar drifts under scroll until the selection next changes. Wire a scroll listener only if your UX demands live tracking.
6. **Fire the buttons through `run`, not synthetic keystrokes**, so a user's rebind doesn't rewire your button ([Toolbar commands](../consumer-guide.md#toolbar-commands)).
7. **Grey the declining buttons out with `can`, on the same event.** Ask it per button and disable the ones that answer `false`, so a selection spanning blocks shows the link button dimmed rather than dead while the format toggles stay live. Still read `run`'s boolean.
8. **Paint the pressed states with `isCommandActive`, on that same event.** A selection already inside a bold run shows the bold button pressed (`aria-pressed` is the accessible spelling), and pressing it then unwraps. In live mode, a selection inside a link shows the link button pressed, and clicking it opens that link's card.
9. **Keep focus in the document**, for the same reason the insert toolbar does: cancel the button's mousedown default, or `select` the saved selection back before calling.

```ts
editor.on('selection', ({ selection }) => {
	if (!selection || selection.empty || selection.cells) return hide();
	const [first] = editor.view.boxesOf(selection);
	if (first) showAbove(first); // DOMRect of the first visual line
});
```

The editor's own bar is this recipe, built out (`src/lib/components/menu/SelectionToolbar.svelte` in the aragonite repo), if you want a full reference to read.

## Recipe: an insert toolbar

`insertMarkdown(md)` and `view` are a toolbar: one writes, the other positions. Since bytes are the API, every construct is a snippet, including one a plugin contributes, with no new call to learn.

```svelte
<button
	onmousedown={(e) => e.preventDefault()}
	onclick={() => editor.insertMarkdown('| Column | Column |\n| --- | --- |\n|  |  |\n')}
>
	Table
</button>
```

1. **Don't let the button take focus.** The call inserts at the caret, and a button that focuses on press has already destroyed it, so the call resolves `false`. Cancel the press default, as above, so focus never leaves the document, or stash `editor.selection` and `select` it back before inserting.
2. **Hand it canonical bytes.** A table button inserts `'| Column | Column |\n| --- | --- |\n|  |  |\n'`; a fence button `'```lang\n\n```\n'`. A block of one line, such as a rule's `'---\n'`, goes in as text after text, so pass `{ placement: 'below' }` with it. (A table is also typeable: a lone header row completed with `Enter` creates the same thing, per [Keyboard shortcuts](../consumer-guide.md#keyboard-shortcuts).)
3. **Position with `view`.** `caretBox()` anchors a bar to the insertion point, `boxOf(block)` to the block. Both are viewport-space snapshots; read them again on the next `selection` event.
4. **Await the call before reading the result**, or read it on the `edit` channel: the commit lands on the editor's own flush, not on the line after the call.

The showcase's insert strip is this recipe, built out (`src/routes/InsertToolbar.svelte` in the aragonite repo), down to greying its buttons off the `selection` event while there's no caret to insert at.

## Recipe: a typed-trigger menu

Tag autocomplete on `#`, a document picker on `[[`, a mention on `@`: a list that follows the caret while the author keeps typing, a caret menu. This is the one piece of chrome not to build yourself from `view` and a key listener, because the editor has to be the one to notice the trigger, hold the keys, and write the pick. You hand it a trigger and some rows, as a plugin value written inline:

```ts
import { definePlugin, menu, type MenuRow } from '@voithos-labs/aragonite/plugin';

export const docLinks = menu<MenuRow & { linkText: string }>({
	label: 'Link a document',
	trigger: '[[',
	where: 'anywhere',
	// End the session once the author closes the link by hand.
	accepts: (query) => !/[\]\n]/.test(query),
	rows: async (query) =>
		(await searchTitles(query)).map((doc) => ({
			id: doc.id,
			label: doc.title,
			detail: doc.folder,
			linkText: doc.linkText
		})),
	pick: (row, pick) => void pick.write(`[[${row.linkText}]]`)
});

const plugins = [
	definePlugin({ name: 'doc-links', version: '1.0.0', editor: '*', contributes: () => ({ menus: [docLinks] }) })
];
// A shortcut or a toolbar button: types `[[` at the caret and opens the same list.
editor.openMenu(docLinks);
```

1. **`rows` is the whole data contract.** Return an array, or a promise of one for a list read off an index. A slow answer a later keystroke superseded is dropped, and a rejection is reported on the `error` event and reads as an empty list. Give a row an `id` if two rows can share a label; it's also what keeps a screen reader on the same row as the query narrows the list.
2. **A pick writes nothing until you write through it.** `pick.write(text)` swaps the trigger and the query for one line of text, caret after it, as one undo entry; add a trailing space there if your construct wants one. A line break is refused, because those bytes belong to one block.
3. **A block goes in with `pick.insertBlock(markdown)`.** It takes the trigger and the query out and puts the block in the way a paste would: on a line with nothing else on it the block replaces the line, and on a line with text it lands in a new paragraph below. That's the shape for a `/` command, and the bundled slash-commands plugin works exactly like this. `pick.run(command, arg)` does the same with a command instead (slash's heading rows turn the line into a heading that way), still one undo step.
4. **A pick can wait.** If you fetch a title first, the author keeps typing meanwhile, and whatever you write when the answer comes lands as its own undo step, after their typing, where the query was. It comes back refused instead (`moved`) if they changed the trigger or the query, or (`unloaded`) if the host loaded another note.
5. **An empty list holds no key.** While rows are showing, the editor takes ArrowUp, ArrowDown, Enter, Tab and Escape before the focused block sees them. With nothing to show, the list is gone and Enter is the author's own Enter again, while the session stays alive for the next keystroke.
6. **`where` and `accepts` are your grammar.** A tag opens only after a space or at a line's start (the default, so `C#` stays text) and ends on a space; a link opens `anywhere`, accepts spaces and ends on `]`. `openMenu(menu)` skips `where`: the gesture is the author's say-so. `openMenu(menu, query)` types a query after the trigger too, so the list opens narrowed.
7. **Some places never open a list, whatever your grammar says.** A trigger you type only opens where the bytes are prose: inside an inline code span, a link's destination or title, an image, an autolink or raw HTML it opens nothing, so a `#` in a URL fragment stays a fragment, and a destination still being typed (its closing `)` hasn't arrived yet) counts as a destination too. A link's own text is prose, and a trigger there opens. And no list opens at all in a table cell, in reading mode, or over a selection.
8. **Escape dismisses for good.** What was typed stays, and typing on does not reopen the list; only a new trigger does.
9. **Style it as you would the editor's other menus.** The list is the shared `.md-menu` surface and reads the same tokens. For rows richer than a label and a detail (a snippet, a highlighted match), pass a `view`: a function that fills the element the editor hands it, given your `row`, whether it's `active`, and the `query`. It hands back an `update`, called as the row turns active or the query changes, and a `destroy`, where you unmount whatever you rendered there. In Svelte, `view: svelteView(TagRow)` (from `@voithos-labs/aragonite/svelte`) makes one from a component. A row whose view throws falls back to the default label, and the throw shows up on the `error` event. Your row keeps your page's styles, since the editor's reset stops at it.
10. **Rows can read the document.** `rows` gets `{ editor }`, so a tag list built from every tag in the note reads `editor.doc`, and `editor.selection` says where the query is (leave the tag being typed out of its own list).

In the aragonite repo, `src/routes/test/plugins/inline-menu/doc-link-menu-plugin.ts` is this recipe over a late list, `packages/slash-commands/src/slash-source.ts` over picks that insert blocks, and the tag menu in `examples/showcase/tag-marks.ts` is the document-reading kind from the last point.

## Rewriting a document

For inserting at the caret rather than rewriting, the call is [`insertMarkdown`](../consumer-guide.md#inserting-markdown-at-the-caret). For rewriting a whole document (converting legacy syntax, migrating content, applying a bulk fix), work at the document level: read `doc.text`, transform the Markdown, and `load` the result.

```ts
function normalizeBullets() {
	editor.load(editor.doc.text.replaceAll(/^\* /gm, '- '));
}
```

The replacement is one document swap, so undo history and the caret don't survive it, and it's heard as `load` rather than `edit`. A rewrite that leaves the text as it was is skipped by a `source` write but not by `load`, so compare first if undo should survive a no-op.

A transformer working over `parse`'s output can lean on how the document is put back together: `serialize` is exactly `prefix + Σ(child.leadingTrivia + child.raw) + suffix` over the document's top-level children, so a rewrite can replace a top-level block's `raw` and reassemble without touching the rest. Only the top level counts: a container's `raw` already holds its children's bytes, so editing a nested block's `raw` changes nothing `serialize` reads.

````ts
import { parse, serialize } from '@voithos-labs/aragonite';

const doc = parse(editor.doc.text);
for (const block of doc.children) {
	if (block.kind === 'fencedCode') block.raw = block.raw.replace(/^```js\b/, '```javascript');
}
editor.load(serialize(doc)); // every other block's bytes are exactly as they were
````
