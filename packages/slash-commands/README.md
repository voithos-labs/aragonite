# @voithos-labs/aragonite-slash-commands

Slash commands plugin for [aragonite](https://github.com/voithos-labs/aragonite).

## What it does

Type `/` at the start of a line or after a space, and a list opens for all the blocks. Typing narrows it by name or keyword (`/td` finds the to-do list), Enter picks, and Escape closes it.

Note:

- On an empty line, the block replaces the line. On a line with text, the `/query` goes and the block lands below, except a heading, which turns the line itself into one.
- Two rows take a word after a space: `/code js` opens a code block tagged `js`, and `/table 3x4` makes a table three columns wide and four rows tall.

The built-in rows, by id:

| id               | Row            | Writes                                      |
| ---------------- | -------------- | ------------------------------------------- |
| `bullet`         | Bulleted list  | `- `                                        |
| `numbered`       | Numbered list  | `1. `                                       |
| `todo`           | To-do list     | `- [ ] `                                    |
| `quote`          | Quote          | `> `                                        |
| `divider`        | Divider        | `---`                                       |
| `code`           | Code block     | an empty fence                              |
| `table`          | Table          | two columns, a header row and one empty row |
| `h1`, `h2`, `h3` | Heading 1 to 3 | turns the line into that heading            |

The first party plugins add rows of their own when they're installed, each id led by its plugin's name: `admonitions/admonition` (Note), `details/details`, `latex/block` (Math block), `mermaid/diagram` and `toc/toc`.

## Install

```bash
npm install @voithos-labs/aragonite @voithos-labs/aragonite-slash-commands
```

Btw, the plugin's version should match the editor's version.

## Use it

```ts
import { slashCommands } from '@voithos-labs/aragonite-slash-commands';

const plugins = [
	slashCommands({
		entries: [
			{ id: 'shrug', label: 'Shrug', insert: '¯\\_(ツ)_/¯' },
			{
				id: 'today',
				label: 'Today',
				run: async (pick) => {
					await pick.write(new Date().toDateString());
				}
			}
		],
		exclude: ['divider']
	})
];
```

Hand `plugins` to the editor. `slashCommands` on its own works too, if you're happy with the built-in rows. There are two options:

- `entries` adds rows of your own, after the built-in ones. Each has an `id` and a `label` (an `icon` and `keywords` too, if you like), plus exactly one of `insert` (Markdown to drop in) or `run` (a function). Reuse a built-in id and your row shows instead of the built-in one.
- `run` gets the pick, plus the word typed after a space if the row sets `takesArgument: true`. The `/query` stays in the text until you write through the pick: `pick.write(text)` swaps it for a line of text, `pick.insertBlock(markdown)` for a block. It can be async, and if it waits on something (a picker, a fetch), a late answer can't land in another note: the pick refuses once the host loads one.
- `exclude` hides built-in rows by id.

Calling the plugin again lays the new options over the old ones field by field, so `slashCommands({ entries: [stamp] })({ exclude: ['table'] })` keeps the stamp row, and `({ entries: [] })` is how one editor drops them. A row with neither `insert` nor `run` (or both) gets reported, and that editor runs the plugin on its defaults.

`Ctrl+/` (`Cmd+/` on a Mac) types the `/` for you, and `editor.run('slash-commands/open', 'table')` opens the list already narrowed, which is how a toolbar button or a touch UI gets there.

## More

The [consumer guide](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/consumer-guide.md#bundled-plugins) lists the first party plugins, and the plugin API reference's [section on insert menus](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/plugin-api.md#insert-catalogue) describes how a plugin's own block gets into this list (and takes a word after a space, the way `/table 3x4` does).

## License

Aragonite and its first party plugins are free software, released under [MPL-2.0](./LICENSE): use it, study it, fork it, embed it in whatever you're building, closed source included. The one string attached: if you change the lib/plugin's files, you share those changes under the same license.
