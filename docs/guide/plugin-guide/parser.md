# Teaching the parser

Part of the [plugin guide](../plugin-guide.md). A maker reads your block type from the shape you give it (a `match` for `lineBlock`, a `fence` for `fencedBlock`, `lines` for `container`), so there's no parser code to write. Three questions are still yours:

1. where your type sits among the built-ins,
2. whether its first line cuts a paragraph short,
3. and how a construct whose lines must sit together ever gets typed.

## Where your type sits

The editor tries block types in order, and the first that reads a line takes it. `before` puts yours ahead of the built-in types it names, by reference, so its place can't drift:

```ts
container({
	name: 'definition',
	// Ahead of the link reference definition, which would read `[^1]: x` as one.
	before: builtin.blocks.linkReferenceDefinition
	// ...
});
```

Name a built-in when it would also read your syntax. That's also how you take bytes over from one: your type owns them in an editor running your plugin, and an editor without it reads them the built-in's way, unchanged. A code fence is the common case, and `fencedBlock({ fence: { info: 'mermaid' } })` takes those fences from the code block without a `before`.

A fenced block's closer is the editor's to find. Type the closing line a few blocks down and the lines between join your block, the way a reload reads them. Leave one with lines of your own unclosed and its opening line stays plain text; a code fence, as ever, takes in everything below it.

## Cutting a paragraph short

A line that opens your block right under a paragraph's text joins that paragraph, unless the type says `interrupts: true`. Then it cuts the paragraph short, the way a heading does. The parrot says it, so `%%parrot` under a line of text is still a parrot.

## Typing a multi-line construct into existence

A grammar whose lines must be **adjacent** (a table's header over its delimiter, a `$$` fence over its closer) can never get there by typing at all, because Enter splits a paragraph into a blank-line-separated pair, and two adjacent prose lines would just re-parse as one paragraph. A block type's `complete` closes that gap: it reads the one line the user typed and answers the canonical lines that complete it.

```ts
fencedBlock({
	// ...
	complete: {
		on: 'enter',
		line: /^\$\$$/,
		complete: () => ({ lines: ['$$', '', '$$'], caret: { line: 1, col: 0 } })
	}
});
```

It only runs on a one-line block of prose with no markers of its own and the caret at its end, so the line it reads is the whole typed line and never a block's own markers. `line` is a pattern; `complete` gets its match, and answers `null` to decline, so the press splits as usual. A pattern that takes any line (`/^.*$/`) hands `complete` the whole line to decide on.

With that, typing `$$` into an empty paragraph and pressing Enter leaves the document holding `$$\n\n$$\n`, with the caret on the empty middle line, ready for the formula. `on: 'both'` also tries it as the line is typed, no Enter needed, which suits a line that means one thing the moment it's complete (a lone `$$`). `'enter'` is the safe choice when a longer line might still be on its way, as a table's header row might.

Two rules for the answer:

- `lines` come **without** line endings. The editor attaches the block's own (or the document's), so a CRLF document stays CRLF.
- The caret is a `line` and `col` inside the lines you wrote, never a byte offset, since only the editor knows which line ending went in.

The completion is one undo entry: undo gives you back the typed line with the caret at its end.

Two bounds worth knowing:

- Your lines are re-parsed by the ordinary parser, so a completion can only create what a reload of those bytes would produce: your type's own `fence` or `match` has to read them.
- A completion sees a line, never a position, so a grammar that's only legal at one place in the document isn't a completion candidate.
