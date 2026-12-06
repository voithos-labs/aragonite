# One process, many editors

Part of the [plugin guide](../plugin-guide.md). It builds on [the plugin unit](../plugin-guide.md#the-plugin-unit), where `definePlugin`, `defaults` and the `plugins` prop come from.

Each editor that lists your plugin calls its `contributes(options)` with that editor's options, so the local variables of one call are that editor's state. For anything the block types and commands don't cover (a listener, a count you keep), return a `setup(editor)`: it runs once the editor is mounted, gets your plugin's `Editor`, and may return a cleanup the editor runs at unmount or when the host's `use` turns your plugin off. What you add through `editor` (a listener from `on`, an overlay) goes away with your plugin anyway.

```ts
contributes: () => ({
	setup(editor) {
		editor.id; // 'editor-1' (the next editor to mount gets 'editor-2')
		editor.doc.text.length; // the document as it stands, read again whenever you need it
		editor.mode.name; // 'source'
		return () => {}; // runs at unmount
	}
});
```

The rest of `Editor` (`selection`, `view`, `on`, `run`, `edit`, `repaint` and more) is in the [API reference](../plugin-api.md#the-plugin-unit).

## Recipe: per-instance derived state

There's no plugin-state field on the platform, and you don't need one. Keep the state in `contributes`' own variables, recompute it on the `edit` event, and drop it in the cleanup.

```ts
import { definePlugin } from '@voithos-labs/aragonite/plugin';

interface WordCountOptions {
	live: boolean; // recount on every edit, or only at mount
}

export const wordCount = definePlugin<WordCountOptions>({
	name: 'word-count',
	version: '1.0.0',
	editor: '*',
	defaults: { live: true },
	contributes: ({ live }) => {
		let words = 0; // this editor's count
		return {
			setup(editor) {
				const recount = () => (words = editor.doc.text.split(/\s+/).filter(Boolean).length);
				recount(); // seed on mount
				return live ? editor.on('edit', recount) : undefined;
			}
		};
	}
});
```

## Recipe: per-instance options

Two editors may want different options; a split-pane host is the classic case. The host calls your plugin with the options for one editor:

```svelte
<Editor source={left} plugins={[wordCount({ live: true })]} />
<Editor source={right} plugins={[wordCount({ live: false })]} />
```

The options land on your `defaults` one field at a time. A field passed replaces yours whole (an array too, nothing gets concatenated), and a field left out keeps its default.

`definePlugin<WordCountOptions>` carries the type through, so `contributes` reads them typed with no cast. The type is your word, though, not a check. What checks is **`validate(options)`**: return a sentence when they're unusable, and the editor reports it, naming your plugin, and runs your plugin on its defaults, so somebody's typo never takes their document down.

```ts
validate: ({ live }) => (typeof live === 'boolean' ? undefined : '`live` takes true or false');
```
