# @voithos-labs/aragonite-spellcheck

Spell check for [aragonite](https://github.com/voithos-labs/aragonite): misspelled words get a red wave, right click for fixes.

## What it does

- A misspelled word in prose gets a red wave under it.
- Right-click a misspelled word and its suggestions lead the menu
- Select exactly the word and the selection toolbar grows a "Spelling" row
- Rest the pointer on a misspelled word for a moment (400 ms, [or however long you like](#the-hover-card)) and a card with its suggestions opens under it
- "Add to dictionary" shows only when something keeps the words a user adds, and "Remove from dictionary" over an added word only when something can forget it (more on this later).

The built-in dictionary is SCOWL's en_US word list. It gets lazily loaded the first time a word is checked (about 200 KB).

## Install

```bash
npm install @voithos-labs/aragonite @voithos-labs/aragonite-spellcheck
```

Btw, the plugin's version should match the editor's version.

## Use it

```ts
import { spellcheck } from '@voithos-labs/aragonite-spellcheck';

const plugins = [spellcheck];
```

Hand `plugins` to the editor. That's the basic setup. On React, Vue or plain JS, import `@voithos-labs/aragonite-spellcheck/style.css` beside the editor's stylesheet, since the wave lives in that file.

### Keeping added words

The editor never stores a word on its own. Pass the words you saved and a function that hears each new one, and "Add to dictionary" shows up. Pass one that forgets a word too, and right-clicking an added word offers "Remove from dictionary":

```ts
spellcheck({
	words: savedWords, // accepted beyond the dictionary
	onAddWord: (word) => saveWord(word), // called with each word a user adds
	onRemoveWord: (word) => forgetWord(word) // called with each word a user takes back
});
```

Leave `onAddWord` out and there's no "Add to dictionary", since nothing would keep the word. Leave `onRemoveWord` out and an added word stays added. A word in `words` counts as added, so it can be taken back too. `onRemoveWord` hears the word as the user wrote it, so match it ignoring case and accents: `Tset`, added at a sentence start, can come back as `tset`.

If your app has nowhere better, `localStorageWords(key)` keeps them in the browser's localStorage, and forgets them:

```ts
import { localStorageWords, spellcheck } from '@voithos-labs/aragonite-spellcheck';

spellcheck(localStorageWords('my-notes:spelling'));
```

### Sharing a dictionary, or bringing your own

Each editor makes its own English dictionary unless you pass one. Pass the same one to two editors and a word added in one stops being flagged in both:

```ts
import { englishDictionary, spellcheck } from '@voithos-labs/aragonite-spellcheck';

const dictionary = englishDictionary({ words: savedWords, onAddWord: saveWord, onRemoveWord: forgetWord });
const plugins = [spellcheck({ dictionary })];
```

Once you pass a `dictionary`, the plugin ignores its own `words`, `onAddWord` and `onRemoveWord`. Give them to the dictionary instead. Any object with this shape works, so another language or a server-side checker can stand in:

```ts
interface Dictionary {
	check(word: string): boolean | Promise<boolean>; // spelled right?
	suggest(word: string): readonly string[] | Promise<readonly string[]>; // best first
	add?(word: string): void | Promise<void>; // present only if something keeps the word
	added?(word: string): boolean; // did a user add it? answers at once, and comes with `remove`
	remove?(word: string): void | Promise<void>; // present only if something forgets the word
	watch?(changed: () => void): () => void; // call `changed` when the accepted words change
}
```

A word is checked once and its answer kept, until `watch` says the words changed; then every word is checked again. `added` is asked each time a menu opens over a right word or a selection takes one, so it answers at once, never with a promise. To ship words of your own that a user can't take back, wrap `added` to say no for them. A `check` that throws or rejects counts the word as spelled right and reports the error.

### The hover card

The card waits 400 ms before it opens, so a pointer passing over your prose opens nothing, and it stays 300 ms after the pointer leaves, long enough to travel from the word onto the card. Both are yours to tune, in milliseconds:

```ts
spellcheck({
	hoverOpenDelay: 250, // rest on the word this long before the card opens
	hoverCloseDelay: 500 // keep the card this long after the pointer leaves
});
```

`hoverOpenDelay: 0` opens it the moment the pointer lands.

### The keyboard

The card can open from the caret too. Bind the editor's `decorations.activateAtCaret` command to a chord, and that chord inside a misspelled word opens its suggestions. It has no chord until you give it one, through the editor's `keybindings` prop:

```ts
const keybindings = [{ chord: 'Alt+Enter', command: 'decorations.activateAtCaret' }];
```

In the right-click menu and the card the chord opens, the up and down arrows and Enter pick a row. The card your pointer opens leaves them to your typing, until you press the chord with the caret in that word. Escape closes any of them without writing anything.

### Your own menu

If you draw your own spelling UI, two functions do the reading and the writing, over the editor's handle and the dictionary you passed the plugin:

```ts
import { misspellingAt, replaceWord } from '@voithos-labs/aragonite-spellcheck';

const caret = editor.selection; // { from, to, ... } in document bytes, or null
const word = caret && (await misspellingAt(editor, caret.from, dictionary));
// { from: 14, to: 17, word: 'teh' }, or null when the word there is spelled right

if (word) {
	const [fix] = await dictionary.suggest(word.word); // 'the'
	await replaceWord(editor, word, fix); // { ok: true }, as one undo step
}
```

`replaceWord` refuses with `{ ok: false, reason: 'moved' }` when the word's bytes no longer spell it (an edit landed in between), and writes nothing.

### Styling

Two tokens on the editor set the wave: `--md-spell-color` (its color, `#e5484d` by default) and `--md-spell-wave` (the curve, an SVG used as a mask). Each wave is a `.decoration-overlay.spell-overlay` element, for anything past that.

## More

The [consumer guide](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/consumer-guide.md#bundled-plugins) lists the first party plugins, and the plugin guide's [decorations](https://github.com/voithos-labs/aragonite/blob/main/docs/guide/plugin-guide/decorations.md) page shows how the waves are painted, for when you want marks of your own.

## License

Aragonite and its first party plugins are free software, released under [MPL-2.0](./LICENSE): use it, study it, fork it, embed it in whatever you're building, closed source included. The one string attached: if you change the lib/plugin's files, you share those changes under the same license.
