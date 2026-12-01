# Recipe: a render-primary block

Part of the [plugin guide](../plugin-guide.md).

Some blocks aren't text at all: a diagram, a chart, an embed, content that renders as a picture and is edited through its own UI rather than through the editor's caret. The bundled mermaid plugin is the worked example: a fenced block drawn whole (`edit: 'box'`), with a textarea of its own.

````ts
const edit = command<Block<never>, DiagramUi>({
	id: 'edit',
	title: 'Edit diagram',
	run: (_editor, _block, ui) => (ui ? ui.openEdit() : false) // undefined while scrolled away
});

const diagram = fencedBlock({
	name: 'diagram',
	label: 'Diagram',
	fence: { info: 'mermaid' }, // the editor reads, writes and grows the fence
	sample: '```mermaid\ngraph TD\n```',
	insert: { label: 'Diagram', icon: 'workflow', insert: '```mermaid\n\n```\n' },
	height: () => 320,
	chords: { 'Mod+M': focusView },
	commands: [edit], // no key, no row: a host binds or runs it
	edit: 'box',
	draw: svelteBlock(DiagramBlock, { context: new Map([[RENDERS, rendersFor(renderer)]]) })
});
````

- **Claim the fence by its info string.** `fence: { info: 'mermaid' }` takes the fences the code block would, gated on the info string's first word. The editor finds the closer, grows a fence past a body line that would close it, and keeps every write legal, a find and replace or a range delete included. Without your plugin the same bytes are a code block.
- **Draw the picture; the editor draws nothing.** A box gets no caret. Your component shows the picture, reads `ctx.theme` where the engine paints its own colours (a theme switch redraws), and takes its engine from your options through `contributes`, so each editor has its own renderer and cache.
- **Write the body once, as the box closes.** Seed the textarea from `block.body` (it breaks lines with a bare LF), and on close or Ctrl+Enter call `editor.edit().body(block, text).commit()`. The editor puts back the block's line endings and grows the fence. Hand `save` too: the editor calls it before an undo, a redo or a mode switch and as the block scrolls out of the window, so the text isn't lost, and a new document drops it. Hold no draft open while the box sits closed: an open draft costs every write in the document a record.
- **Re-seed when the bytes change under you, and on every opening.** An undo or a host's write changes `block.text` while the box is open, and an undo can open it again on its own (an empty diagram); seed it again, or the next close writes text based on bytes that are gone.
- **Give the box the editor's source look.** Add the class `md-source-surface` to your open source (the textarea), and keep only your own padding and overflow beside it. The latex and toc plugins add it to their open source the same way.
- **Keys.** Start the textarea's key handler with `if (neverACommand(e)) return;` and stop the event there, so Ctrl+Z is the textarea's own once it's typed in. Until then let undo and redo through: an undo can reopen the box with the caret inside, and the redo pressed next is the editor's. At its edges an arrow calls `ctx.leave(edge, x?)`: pass the column an up or down arrow came in with (`focus.enter`'s `x`) to keep it. A host's `select` and an undo hand back an `offset` your `offset()` gave; put the caret there. Escape gives whole-block focus back with `ctx.focusWhole()`.
- **Your commands reach the drawing through `controls`.** List an Edit with no key in `commands`, and give `useDrawn` `controls` with what it opens. No type checks a component's controls against its commands, so `check`'s `drawnCommand` row runs each one with it.
- **Claim a press with `keep(event)`, never `stopPropagation()`.** Your component sits inside the editor, so a press it stops never reaches the editor's drag-select or clicks, and a dev build says which drawing did it. Answer true from `keep` for the presses that are yours (a pan, your toolbar, your textarea) and the editor leaves them alone.
- **Show whole-block focus with `ctx.focused`.** The editor's focus host sits beside your drawing, not inside it, so `:focus-within` on your root misses it.

**What you give up with the textarea.** The code text isn't editor-native: no cross-block selection through it, and the caret, IME and undo inside it are the browser's. The editor's chords resume once focus leaves.

Want a source view with a native caret instead? Rebuild the block on the editor's text element (block math's shape: a `fencedBlock` with `edit: 'source'`), the [editable-content](editable-content.md) page's subject.

## Whole-block focus

A box is focused as a whole: arrows stop on it, a Backspace beside it focuses it before a second press deletes it, Enter opens a paragraph below, and Alt+arrows move it. DOM focus goes to a hidden editing host the editor keeps beside your drawing, not to your element, so a test checks that the block holds focus rather than your element, and your CSS reads `ctx.focused` rather than `:focus-within`. The host is the block's one tab stop, so there's no tab-order work on your side.
