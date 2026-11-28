# Block commands

Part of the [plugin guide](../plugin-guide.md). The worked commands, the conspiracy's `allege` and `debunk` chords, come from [the container walkthrough](container-walkthrough.md#the-plugin).

**A block type's `chords`, `actions` and `commands`**

A plugin value gives its block type keys and menu rows that act on one block. Each names a `command` whose argument is the block:

```ts
const cycle = command<Block<AlertData>>({
	id: 'cycle',
	title: 'Next kind',
	run: (editor, block) => void editor.edit().data(block, { type: next(block.data.type) }).commit()
});

const alert = container<AlertData>({
	// name, label, lines, sample, insert ...
	chords: { 'Mod+7': cycle },
	actions: [{ label: 'Next kind', icon: 'info', command: cycle }]
});
```

Listing the block type is enough; the editor lists `cycle` with your commands. The key works in the alert and in any block inside it, where a key that block binds itself runs first: bound on the alert, `Mod+B` in its paragraph still bolds. A container type can't take a key the text inside edits with: `Enter`, `Backspace` and `Delete` don't compile there, and a letter, `Mod+V` or an arrow leaves its plugin out, with a message naming the key. `editor.run(cycle)` with no block runs on the nearest alert around the caret, and comes back `false` with none; over a selection across blocks, it and the key run once on each alert the selection covers, as one undo step, and the selection stays. The key does that wherever it lands, in an alert or in the paragraph after one. A host moves the key with `keybindings: [{ kind: alert, chord: 'Mod+Shift+7', command: cycle }]`. `Tab` stays the page's. Where another plugin's command holds your key as its chord, the plugin listed later is left out.

A key that breaks the line wants what Enter does over a selection instead: make its command with `overRange: 'afterRemoval'`. Then the key removes the selection as a typed letter would, and runs your command where that letter would have landed, once. That happens when the block there is one of yours and binds the key to it; a key landing elsewhere runs nothing. Your `when` is asked of that block first, as it stands: say no and your command writes nothing, and the key does what it would if you hadn't bound it (Enter still removes the selection and breaks the line). `editor.run` does the same over a selection across blocks, and comes back `false`, writing nothing, where the text would land outside your blocks; inside one of your blocks it does the same over a mouse or keyboard selection. Your command's fourth argument says a removal ran (`how.afterRemoval`), so an "Enter on an empty line" branch can skip: the line is empty because the selection went.

```ts
const newVerse = command<Block<never>>({ id: 'new-verse', title: 'New verse', overRange: 'afterRemoval', run: splitVerse });
// chords: { Enter: newVerse }
// select from '~ ro|ses' into 'vio|lets', press Enter: '~ rolets' is left, then splitVerse runs on it
```

Where your key is bound both ways (one type's command removes, another's runs per block), the block where the text lands decides: if it removes, that's all that runs.

A command the block answers with neither a key nor a row goes in `commands: [edit]`: an Edit a host binds with `keybindings` or runs with `editor.run('diagrams/edit')`. It runs on its block like the others, and gets the drawing's `controls` too.

The rows show in the right-click menu. A block picked up whole lists them above Copy. Right-click in text inside the alert and they come as one flyout named for the type, with its `icon` where it has one (a glyph's name, or `{ svg }` with your own markup), above Cut. A row is greyed where the command's `when` says no.

A row's `label` can be a function of the block, asked each time the menu opens, so the row says what a click will do: ``label: (block) => `Make it ${next(block.data.type)}` ``. A label function that throws, or answers no text or blank text, shows the command's `title` instead and reaches `onError` under your plugin's name.

A command takes no argument but its block. For "set the kind to one of eight", make one command per kind:

```ts
const setKind = Object.fromEntries(
	KINDS.map((kind) => [
		kind,
		command<Block<AlertData>>({
			id: `set-${kind.toLowerCase()}`,
			title: `Make it a ${kind.toLowerCase()}`,
			run: (editor, block) => void editor.edit().data(block, { type: kind }).commit()
		})
	])
);
// actions: KINDS.map((kind) => ({ label: kind, command: setKind[kind] }))
```

**`command({ id, title, chord?, when?, run })`**

The editor-wide sibling, for a plugin value: list it in `contributes` as `commands`, and it runs regardless of which block holds focus, for editor-scope actions like opening a panel. `run` gets your plugin's `Editor` and whatever argument `editor.run(command, arg)` passed (`undefined` from a chord). The editor puts your plugin's name in front of the id, so it runs by value, as `word-count/log`, or by its chord:

```ts
export const wordCount = definePlugin<WordCountOptions>({
	name: 'word-count',
	version: '1.0.0',
	editor: '*',
	defaults: { live: true },
	contributes: (options) => ({
		commands: [
			command({
				id: 'log',
				title: 'Log the word count',
				chord: 'Mod+Shift+L',
				run: () => console.log(count, options) // your options, typed, from the closure
			})
		]
	})
});
```

A `run` that waits on something before it writes (a fetch, a dialog) writes through `editor.edit()`, which comes back refused as `unloaded` if the host loaded another note meanwhile.

The chord binds in the **plugin-global tier**, the last step in the chord priority order [the consumer guide's Rebinding chords](../consumer-guide.md#rebinding-chords) lays out. Four consequences:

- A plugin chord never shadows a built-in: a built-in kind's own chord beats yours **on that kind, not elsewhere**.
- A chord the editor takes everywhere (undo, redo, and the search bar's `Mod+F` / `Mod+H`), or one an earlier plugin in the same list holds, leaves your plugin out of that editor, and the editor tells `onError` why. Only a command that can run without its argument takes a chord, since a key hands it nothing.
- A caret key of the platform the editor runs on (an arrow left or right, a word key, `Home`, `End`, the full list's in [the consumer guide](../consumer-guide.md#keyboard-shortcuts)) yields to the caret: a chord on one warns under `keybindings` in a dev build and never fires there, though a host's own `keybindings` entry can still bind it.
- A throw, or a rejected promise, reaches `onError` under your plugin's name, and counts as run, so the key goes no further.

Chord strings follow the consumer guide's chord model: fixed-order `Mod` / `Alt` / `Shift` plus the key's own value. Shifted-symbol chords aren't modeled, so bind plain digits and letters. A chord the editor can't read is refused up front: in a command it leaves the plugin out with one report, and in a kind's `keymap` (`registerBlockKind`, `augmentBlockKind`) it throws. So `Ctrl+B` (it's `Mod+B`) fails at startup instead of quietly becoming a bare `B` that fires on every keypress.
