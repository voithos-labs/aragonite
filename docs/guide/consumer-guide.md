# Consumer Guide

How to embed, theme, and wire the editor as a library. Everything else has its own doc:

- The [plugin guide](plugin-guide.md): teaching the editor new blocks or new inline syntax.
- The [plugin API reference](plugin-api.md): all the methods in the full authoring surface.
- The [plugin testing guide](plugin-testing.md): proving a plugin behaves before you ship it.
- The [directive grammar](directives.md): what a `:::name` block may look like.

They live in the repo under `docs/guide`, and `main` matches the latest release. On an older version? Open its tag on GitHub.

This is gonna be a long one, so here are the sections:

| Section | What it covers |
| --- | --- |
| [What you are embedding](#what-you-are-embedding) | What you're mounting, how you save, and a few things worth knowing before the rest |
| [What your build needs](#what-your-build-needs) | Node version, TypeScript settings, and which of the package's two builds your bundler gets |
| [Where it runs](#where-it-runs) | The browsers, devices and frameworks the editor is tested on |
| [Mounting without Svelte](#mounting-without-svelte) | React, Vue and plain JavaScript: the two components, `createEditor` under them, and SSR in Next and Nuxt |
| [The public surface](#the-public-surface) | What the package exports, and what the version number promises about it |
| [Props](#props) | Every prop, and which ones you can change after mount |
| [The instance surface](#the-instance-surface) | The methods on a mounted editor: read the document, move the caret, run commands |
| [Events](#events) | The nine channels an editor reports on, and what each one carries |
| [Presentation modes](#presentation-modes) | One document shown five ways, from raw Markdown to fully rendered |
| [Images and links](#images-and-links) | Rewriting URLs, importing pasted images, and which URLs the editor refuses to load |
| [Plugins](#plugins) | Listing plugins per editor, and the thirteen that ship in the box |
| [Theming](#theming) | The CSS variables the editor reads, and three ways to restyle it |
| [Keyboard shortcuts](#keyboard-shortcuts) | Every shortcut, how to rebind or disable one, and which keys the editor swallows |
| [Embedding in a host layout](#embedding-in-a-host-layout) | Letting your page scroll the editor, and putting your own content above the document |
| [Building your own chrome](#building-your-own-chrome) | Toolbars, highlights and navigation built around the document: decorations, screen geometry, and search without the built-in bar |
| [Recipes](consumer-guide/recipes.md) | Its own page: navigating to a block, a selection toolbar, an insert toolbar, a typed-trigger menu, and rewriting a whole document |
| [Shipping it](consumer-guide/shipping.md) | Its own page: what a desktop shell like Tauri or Electron changes about keys and the clipboard, and getting a usable bug report out of a user's session |

## What you are embedding

aragonite is a Markdown editor you mount as a Svelte component, or as a React or Vue one, or with plain JavaScript ([Mounting without Svelte](#mounting-without-svelte) has those three; the snippets elsewhere in this guide are Svelte). You hand it Markdown and read Markdown back, unchanged (there's no in-between document format). On screen the document is a stack of blocks (a paragraph, a heading, a list, a table), each its own editing surface, with the Markdown markers visible but dimmed.

```mermaid
flowchart LR
  app[your app] -- "source" --> parse[parse]
  parse --> blocks[editable blocks]
  blocks -- "doc.text" --> app
  blocks -- "on()" --> app
```

When you want the document on disk, read `doc.text` and write it.

```svelte
<script>
	import { Editor } from '@voithos-labs/aragonite/svelte';
	import '@voithos-labs/aragonite/styles/editor-theme.css';

	let editor;
	const source =
		'> That is not dead which can eternal lie,\n> And with strange aeons even death may die.\n';
</script>

<Editor bind:this={editor} {source} theme="light" />
<button onclick={() => save(editor.doc.text)}>Save</button>
```

A few things in the above example snippet are decently important; you might want to pay attention to them.

1. **`source` seeds the document at mount**, and a later write loads the new text ([Loading another document](#loading-another-document) has the one Svelte catch). It's not a two way bound: the editor never writes back into it, so the document you read is always `doc.text`.
2. **`bind:this` is how you talk to a mounted editor.** For example, you might want to read `doc` and `selection`, or write with `select()` and `run()`. [The instance surface](#the-instance-surface) covers all of it.
3. **`theme` should match your page.** The editor paints no background of its own. Its text takes your page's color, and everything it does paint (menus, the find bar, toolbars, code block fills) uses `theme`'s colors. A fresh app's page is white, hence `light`; on a dark page write `dark`, or nothing, dark being the default. Want the built-in colors and font around the editor too? Wrap it in a `div` with the `aragonite-editor-theme` class and the same `data-editor-theme`, which hands them to the editor's text and to anything of yours inside it. [Theming](#theming) has how to customize the rest.

Two more that aren't in the snippet but bite early: each editor runs only the plugins its own `plugins` prop lists ([Plugins](#plugins)); and `editor.__test.*` is internal and will move, so don't build on it.

And one that surprises people: code blocks paint plain until an editor lists the highlight package. Run `npm install @voithos-labs/aragonite-highlight highlight.js` and add `highlight({ renderer: highlightJs() })` to `plugins` for 24 common languages ([Bundled plugins](#bundled-plugins)). A math block's source under latex shows plain without it too.

## What your build needs

aragonite never imports SvelteKit, so it doesn't care which SvelteKit you're on. It doesn't even need Svelte. The package ships two builds, and its `exports` map picks one for you. A bundler that compiles Svelte gets the source and compiles it with your own components. Anything else (React, Vue, plain JavaScript) gets a prebuilt copy with Svelte compiled in, so your app installs no Svelte at all.

Three things to check. Though, prob already true in sveltekit apps (if thats you, skip ahead).

1. **Node `^20.19.0 || >=22.12.0`.** That floor is Vite's, not ours: a Svelte app compiles the package's Svelte itself, so your bundler's requirement is the real one.
2. **TypeScript resolves the package through its `exports` map**, which needs one of these in `tsconfig.json`:

   ```json
   { "compilerOptions": { "moduleResolution": "bundler" } }
   ```

   `node16` and `nodenext` work too. Classic `node` doesn't read `exports`, and the symptom is odd: the root `@voithos-labs/aragonite` import typechecks fine while every subpath import (`/plugin`, `/svelte`, `/testing`) reports "Cannot find module".

3. **In a Svelte app, your Vite Svelte plugin compiles the package out of `node_modules`**, since the source build ships `.svelte` and `.svelte.js` files uncompiled. That's `vite-plugin-svelte`'s default, so a plain config is all it takes:

   ```js
   // vite.config.js
   import { sveltekit } from '@sveltejs/kit/vite';
   export default { plugins: [sveltekit()] };
   ```

   If you hand-tune `optimizeDeps` or `ssr.noExternal`, keep `@voithos-labs/aragonite` and its plugin packages on the Svelte plugin's side of those lists rather than pre-bundling them.

   Not a Svelte app? There's nothing to configure, but the prebuilt build wants one more stylesheet imported ([Mounting without Svelte](#mounting-without-svelte), below).

## Where it runs

Here's what the editor gets tested on, so you know what's been checked before it reaches your users and what you should try yourself:

| Where | How it's tested |
| --- | --- |
| Chrome, Edge and other Chromium browsers | The whole browser suite, on Linux, on every push |
| Firefox | The same |
| Safari | The same suite in WebKit (Safari's engine) on Linux, on every push, and on macOS nightly and before each release. The stylesheets hold up back to Safari 15, with anything newer behind `@supports` |
| Phones and tablets | Layout and touch at phone width (down to a 320px screen). Typing with a phone's soft keyboard or an IME is still being worked on, so try it on the phones you care about |
| Inside a shadow root | Not supported. Mount the editor in the page's own DOM |
| Svelte, React, Vue and plain JavaScript | Svelte is the main suite. A React 19 app and a Vue 3 app on every push; React 18, Vue 3.3, and Next and Nuxt rendering on the server, before each release. `createEditor` is under both wrappers |

## Mounting without Svelte

React and Vue each get a component, in a package of their own, and both sit on `createEditor`, which mounts the editor into any element from plain JavaScript. All three take the editor's [props](#props) under the same names, and hand you the same handle a Svelte app gets through `bind:this` ([The instance surface](#the-instance-surface) has its methods).

Two things hold for all three:

- **Import the stylesheets once.** Your app gets the prebuilt build, and that one needs its structural CSS imported beside the theme (more in [Theming](#theming)):

  ```ts
  import '@voithos-labs/aragonite/style.css';
  import '@voithos-labs/aragonite/styles/editor-theme.css';
  ```

- **Plugins go in `plugins` as usual.** Every bundled plugin runs here (import its `style.css` too, `@voithos-labs/aragonite-latex/style.css` say, if it has one: admonitions, carousel, details, footnotes, latex, mermaid, parrot, spellcheck and toc do), and so does any plugin that draws with plain DOM. One that ships Svelte components of its own needs a bundler that compiles Svelte; [the plugin guide](plugin-guide.md#what-draws-your-plugin-and-where-it-runs) says which plugins those are.

### React

React 18 or 19. The package peers the core at the exact same version (they release together), so install both:

```powershell
npm install @voithos-labs/aragonite @voithos-labs/aragonite-react
```

```tsx
import { useRef, useState } from 'react';
import { Aragonite, type EditorHandle } from '@voithos-labs/aragonite-react';
import '@voithos-labs/aragonite/style.css';
import '@voithos-labs/aragonite/styles/editor-theme.css';

function Note() {
	const [text, setText] = useState('> That is not dead which can eternal lie,\n> And with strange aeons even death may die.\n');
	const editor = useRef<EditorHandle>(null);

	return (
		<Aragonite
			ref={editor}
			value={text}
			onChange={setText}
			theme="light"
			header={<input placeholder="Title" />}
			style={{ height: '70vh' }}
		/>
	);
}
```

The props are the editor's [props](#props) but `source`, plus a few React ones:

- `value` and `onChange` keep the document in your state. `onChange` gets the whole Markdown after every edit (undo and redo included). The editor holds the document while you type, so `value` only does something when it changes. Hand back what `onChange` gave you and nothing happens. Set it to anything else and it loads as a new document, which clears undo and takes the caret out of the editor, so don't reshape the text inside `onChange` (do it when you save).
- `defaultValue` is the document to start with if you'd rather not hold it in state. `onChange` still reports every edit, or read it through the ref when you need it.
- `header` is a React node, rendered above the first block.
- `className` and `style` go on the element the editor mounts into. Give it a height and the editor scrolls inside it (or let your page scroll it, see [Host scroll mode](#host-scroll-mode)).

The ref is the same handle `createEditor` returns, and it's `null` until the editor mounts. The component is marked `'use client'`, so in Next you can render it from a server component too (the editor itself only shows up once the page reaches the browser). Import the two stylesheets in your root layout there.

### Vue

Vue 3.3 or newer. Same deal: install both, and the wrapper pins the core to its own version.

```powershell
npm install @voithos-labs/aragonite @voithos-labs/aragonite-vue
```

```vue
<script setup lang="ts">
import { ref } from 'vue';
import { Aragonite, type AragoniteInstance } from '@voithos-labs/aragonite-vue';
import '@voithos-labs/aragonite/style.css';
import '@voithos-labs/aragonite/styles/editor-theme.css';

const text = ref('> That is not dead which can eternal lie,\n> And with strange aeons even death may die.\n');
const editor = ref<AragoniteInstance | null>(null);
</script>

<template>
	<Aragonite ref="editor" v-model="text" theme="light" style="height: 70vh">
		<template #header><input placeholder="Title" /></template>
	</Aragonite>
</template>
```

The props are the editor's [props](#props) but `source`, in kebab-case if you like (`presentation-mode="reading"`), plus:

- `v-model` keeps the document in your state, and you get the whole Markdown after every edit (undo and redo included). The editor holds the document while you type, so the bound value only does something when it changes. Hand back what you got and nothing happens. Set it to anything else and it loads as a new document, which clears undo and takes the caret out of the editor, so don't reshape the text on its way back through `v-model` (do it when you save).
- `default-value` is the document to start with if you'd rather not bind one. `@update:model-value` still reports every edit.
- The `header` slot renders above the first block.
- `class` and `style` land on the element the editor mounts into. Give it a height and the editor scrolls inside it, same as in React.
- A boolean option you leave out keeps the editor's default, and a bare attribute (`search-bar`) means `true`.

A template ref on it holds `handle`, the same handle `createEditor` returns (`editor.value?.handle?.doc.text`), and it's `null` until the editor mounts. `plugins` may come from reactive state. In Nuxt, use it as is, no `<ClientOnly>` needed: the server renders an empty container and the editor mounts in the browser. The two stylesheets go in `nuxt.config`'s `css` array.

### Plain JavaScript

`createEditor` mounts the editor into an element you own, for anything that isn't Svelte, React or Vue (plain DOM, a web component, whatever you've got). You get back the handle plus `update` and `destroy`.

```ts
createEditor(target: HTMLElement, options?: CreateEditorOptions): EditorHandle
```

- `target` is the element to mount into. The editor appends itself there, and `destroy` takes it back out. Give `target` a height and the editor scrolls inside it (or let your page scroll it, see [Host scroll mode](#host-scroll-mode)).
- `options` are the [props](#props), with one change: `header` is an element of yours instead of a Svelte snippet.

```ts
import { createEditor } from '@voithos-labs/aragonite';

const title = document.createElement('input');
const editor = createEditor(document.querySelector<HTMLElement>('#note')!, {
	source: '# Hello\n',
	theme: 'light',
	header: title
});

editor.on('edit', ({ doc }) => save(doc.text));
editor.update({ theme: 'dark' });
editor.destroy();
```

`update` takes any subset of the options and works like handing a component new props: an unchanged value does nothing, so passing every option again on each render is fine, and a key set to `undefined` clears it. Except `source`: the editor keeps the document it has (empty it with `''`). The three set-once props (`plugins`, `syntax`, `scrollMode`) are ignored after mount. Call `destroy` before you throw the element away; anything the editor still had in flight then lands nowhere and fires no event.

## The public surface

Everything supported is exported from `@voithos-labs/aragonite`, except the Svelte half: the `Editor` component and its `EditorProps` live on `@voithos-labs/aragonite/svelte`, along with the helpers that turn a Svelte component into a view. A React or Vue app never imports that one, so nothing it type-checks mentions Svelte. Before 1.0 the public surface is still unstable, and the changelog records any change to it.

The table is the exports you'll actually reach for, grouped by job. It's not every type (the per-kind metadata shapes are left out), so for the full list open `dist/index.d.ts` in your `node_modules`.

| Group | Exports | What for |
| --- | --- | --- |
| **Mounting** | `createEditor`, `CreateEditorOptions`, `EditorHandle`, `EditorOptions`, `EditorInstance`, `EDITOR_OPTION_SPECS` | Mounting without Svelte, and the handle you talk to (`EditorInstance` is the `bind:this` one). `EDITOR_OPTION_SPECS` says whether each option is live or set once, and whether it's a boolean, in case you're writing a wrapper of your own |
| **Reading the document** | `Doc`, `Block`, `Piece`, `Selection`, `SelectionInput`, `View`, `Pin`, `Mode`, `Events`, `EditInfo`, `Change`, `mapPos`, `EditorError`, `Draft`, `DraftResult`, `HeadingData` and the other built-in kinds' data types | What the handle's `doc`, `selection`, `view`, `mode`, `on` and `edit()` hand back, every position in document bytes |
| **Prop shapes** | `SyntaxOptions`, `PresentationMode`, `LinkClick`, `PlaceholderBlock`, `KeybindingOverride`, `CommandId`, `InsertMarkdownOptions` | What the `syntax`, `presentationMode`, `linkClick`, `placeholder` and `keybindings` props take, and `insertMarkdown()`'s second argument |
| **Host hooks** | `ResolveImageUrl`, `ImageCrossOrigin`, `ResolveLinkUrl`, `ImageLoadPolicy`, `PastedImage`, `PasteImageHook`, `CodeRunRequest`, `RunCodeHook`, `CodeMenuItem`, `CodeMenuItemsHook` | The URL and image props, the image-import hook, and the code-block hooks |
| **Plugins** | `PluginsProp`, `PluginError` | What the `plugins` prop and `use` take, and what a plugin's failure reports |
| **Commands** | `TOOLBAR_COMMANDS` | The command ids a formatting toolbar runs through `run()` |
| **Search** | `SearchState`, `SearchOptions`, `Match` | The find/replace controller `getSearch()` returns, its options, and one hit |
| **Plugin views** | `PluginView`, `PluginViewHandle` | The shape a painted widget and a menu row draw with (a function that fills an element the editor makes); `/svelte`'s `svelteView()` makes one from a component |
| **Insert catalogue** | `InsertRow`, `MenuIconName` | One row of `inserts`, and the glyph names its icon takes |
| **Parsing** | `parse`, `ParseScope`, `serialize`, `parseInline`, `getContentRange`, `ContentRange`, `isProseKind` | Round-tripping Markdown outside the component, and inspecting a block's inline content and editable range |
| **Node types** | `CstNode`, `Document`, `AnyBlockKind`, `InlineNode`, `NodeView`, `DocumentView` | The parsed document's vocabulary (CST: the concrete syntax tree, the parsed form of a document). Every node the editor hands you to read is a view, so writing to one won't compile |
| **Diagnostics** | `EditorDiagnostics`, `InteractionTraceEntry`, `InputRecording`, `InputRecordingHandle`, `InputRecordingOptions` | What `getDiagnostics()` returns, a trace entry, and an input recording |

## Props

| Prop | What it does |
| --- | --- |
| `source` | Seeds the document at mount; a later write replaces it only when it differs from `doc.text` (see [Loading another document](#loading-another-document)); never two-way bound |
| `theme` | Theme name, reflected to `data-editor-theme` on the editor root: `'dark'` (default), `'light'`, or a name of your own (see [Theming](#theming)) |
| `presentationMode` | How the document presents, from raw source to fully rendered: `'source'` (default), `'reading'`, `'preview-block'`, `'preview-inline'`, or `'live'` (see [Presentation modes](#presentation-modes)) |
| `linkClick` | Which click follows a link in live mode: `'modifier'` (default) is Ctrl/Cmd-click, so a plain click puts the caret in it; `'plain'` is any click, like a web page, and you edit it with the arrow keys, `Mod+K` or "Edit link". Reading mode follows any click either way, and source and preview modes, which show a link's syntax, keep Ctrl/Cmd. Plugin widgets that go somewhere (a footnote reference, say) follow the same click |
| `caret` | Who draws the caret: `'auto'` (default) on a fine pointer, not a touch screen; `'drawn'` on any pointer; `'native'` keeps the browser's plain caret, which can't show bold or italic before you type. Beside an inline widget, between blocks with no text to type into, or at a code chip's edge, the browser can't, so the editor does. Forced colors keep the browser's everywhere. Selection, IME and screen readers stay the browser's |
| `plugins` | The plugin values this editor runs, read at mount; `use(list)` changes them later (see [Plugins](#plugins)) |
| `onError` | Called with each error a plugin throws installing, reading its options, setting up, in a listener or in a command, including the ones raised while the editor mounts, which an `error` listener added in your `onMount` is too late for (see [Events](#events)) |
| `syntax` | Switch a GFM syntax off for this editor: `{ indentedCode: false, setextHeading: false }` (see [Switching a syntax off](#switching-a-syntax-off)) |
| `keybindings` | Rebind or disable the editor's shortcuts, per instance (see [Rebinding chords](#rebinding-chords)) |
| `resolveImageUrl` | Rewrite a raw image URL before it reaches `img.src` (to resolve a relative path, say) |
| `imageCrossOrigin` | The CORS mode to load each image in, asked with the URL `resolveImageUrl` returned, so a picture from another origin can be copied as a picture (see [Images and links](#images-and-links)) |
| `resolveLinkUrl` | Rewrite a raw link destination at render time |
| `imageLoadPolicy` | `'auto'` (load images) or `'placeholder'` (defer loading) |
| `onLinkActivate` | Handle an activated link (the click `linkClick` picks, or any click in reading mode) instead of the default `window.open` |
| `onPasteImage` | Import hook for a paste or a drop that carries image files: you store them, and return the Markdown that stands in (see [Image paste](#image-paste)) |
| `onRunCode` | Execution hook for code blocks: installing it adds a run button to each code block (see [Running a code block](#running-a-code-block)) |
| `codeMenuItems` | Overflow-menu hook for code blocks, asked for its items each time a block's menu opens (see [Running a code block](#running-a-code-block)) |
| `header` | Your own UI above the first block, rendered inside the editor's scroll container (see [The header slot](#the-header-slot)) |
| `scrollMode` | `'self'` (default: the editor scrolls itself) or `'host'` (an ancestor of yours scrolls it; see [Host scroll mode](#host-scroll-mode)) |
| `blockDragHandles` | The block drag handle, revealed on hover and shown outright on touch (default on; reading mode hides it). Only blocks you'd pick up whole carry one (code, tables, equations, diagrams, pictures, list items in a list of two or more, dividers, cards), never prose. `false` removes them, except on a picture; keyboard reorder (Alt+Arrow) always works |
| `searchBar` | The built-in find/replace bar and its Mod+F / Mod+H shortcuts (default on) |
| `searchBarAnchor` | An element to render that same bar into, instead of inside the editor root (see [Where the find bar lives](#where-the-find-bar-lives)) |
| `spellcheck` | The browser's own spell checker on your prose (default on). `false` turns it off. Install a spell-check plugin and it turns the browser's off by itself, so a word never gets two underlines |
| `selectionToolbar` | The built-in formatting popover over a selection: the marks, the link, a heading picker, inline code and copy, plus cut and paste on a touch screen (default on; reading mode never shows it). Off, it's gone for a mouse, but a finger's selection keeps a small bar with just Cut, Copy and Paste, since the editor replaced the phone's own menu. See [Recipe: a selection toolbar](consumer-guide/recipes.md#recipe-a-selection-toolbar) |
| `placeholder` | Faint text an empty block shows until something's typed: a string for an empty document, or a function asked about each empty block (see [A hint in an empty block](#a-hint-in-an-empty-block)) |

**Set once at mount:** `scrollMode`, `plugins`, and `syntax`. A later value is ignored, so set them at mount and leave them. (`plugins` has a way back in, though: the handle's `use`, below.)

**Hooks:** `onPasteImage`, `onRunCode`, `codeMenuItems`, `onLinkActivate` and `onError` can be swapped, added or dropped after mount, and the editor always calls the one you passed last. Same for `resolveImageUrl`, `imageCrossOrigin` and `resolveLinkUrl`, with one catch: they run when a block renders, so an image or link already on screen keeps its URL until its block renders again.

**Read live:** `theme`, `caret`, `searchBar`, `searchBarAnchor`, `selectionToolbar`, `blockDragHandles`, `spellcheck`, `placeholder`, `presentationMode`, `linkClick`, `keybindings`, and `imageLoadPolicy` may change after mount, and so may `header`.

### Loading another document

Switching notes is a `source` write: hand it the new text and the editor replaces the document, clears undo, and says so on `load` (not on `edit`). It compares the write with `doc.text`, not with whatever the prop held last, so writing the text it already holds does nothing and undo survives.

One Svelte thing to watch for: a `$state` ignores a write equal to what it already holds, so that write never reaches the editor at all. Say `source` still holds the text you loaded and the user has typed since. Writing that same text back (to revert, say) does nothing, because as far as Svelte's concerned nothing changed. Hold the loaded document in an object you replace on each load, and the prop re-reads on every load, same text or not:

```svelte
<script>
	let note = $state({ text: '# Hello\n' });

	function load(text) {
		note = { text }; // a new object every time, so the editor hears every load
	}
</script>

<Editor source={note.text} />
```

Echoing `doc.text` back into `source` on every `edit` works too. It reads the whole document every keystroke though, so the object is cheaper.

Or skip the prop and call `load(text)` on the handle. It loads every time, even text the editor already holds, clears undo, and is heard as `load` too. A `source` prop you keep passing takes over again the next time its value changes.

### Switching a syntax off

Two GFM syntaxes catch people out in a rendered view, because the markers that would explain them are hidden: a line that starts with a tab (or four spaces) becomes a code block, and `---` right under a line of text turns that line into a heading. An editor can leave either one out of its grammar:

```svelte
<Editor {source} syntax={{ indentedCode: false, setextHeading: false }} />
```

With `indentedCode: false`, an indented line is a paragraph and its indent is just whitespace. With `setextHeading: false`, a `===` line under text stays part of the paragraph and a `---` line is a divider, which is how GFM reads them once setext headings are out. Only the editor's reading changes, not the file, so GitHub or an editor without the switch still sees its code blocks and headings.

### A hint in an empty block

`placeholder` puts faint text in an empty block, and it's gone with the first letter you type. A string is the simple version: it shows while the whole document is one empty block, and never in reading mode.

```svelte
<Editor {source} placeholder="Start writing…" />
```

Hand it a function instead and it's asked about every empty block on screen, reading mode included. Return the text, or `null` for no hint. Here's the Notion-style one, a hint only where the caret is:

```svelte
<Editor
	{source}
	placeholder={(block) => (block.focused && block.editable ? "Type '/' for commands" : null)}
/>
```

The `block` it gets is a `PlaceholderBlock`:

```ts
{ kind: 'paragraph', path: [2], documentEmpty: false, focused: true, editable: true }
```

`documentEmpty` is true when that block is the whole document, and `editable` is false in reading mode. A few more things worth knowing:

- Empty means nothing's been typed into it, markers aside. An empty `# ` heading gets a hint, painted after the `# `, and a code or math block counts its body, so one with no line inside its fences gets none.
- Table cells aren't asked.
- The hint hides while an IME is composing into the block, since that text isn't in the document yet.
- It's painted in `--md-placeholder-color` (see [Theming](#theming)) and announced to screen readers as `aria-placeholder`, except in reading mode, where a block isn't a field.

## The instance surface

You set the editor up with props when it mounts. After that you talk to it through its handle: `bind:this` in Svelte, the ref in React or Vue, or what `createEditor` returns. Every position it takes or hands back is a **document byte**: an offset into `doc.text`, the Markdown you save. It counts the way a JavaScript string does (UTF-16 units), so an emoji is usually 2, and a server in another language has to convert. Here's what you can read:

| Member | What it answers |
| --- | --- |
| `doc` | The document as it stands: its `text` (the Markdown to save), its blocks, and the block at a byte (see [`Doc`](plugin-api.md#the-plugin-unit)) |
| `selection` | The selection in document bytes, or `null` (see [Reading the document and the selection](#reading-the-document-and-the-selection)) |
| `element` / `id` | The editor's root element, and its id, unique on the page |
| `mode` / `theme` / `plugins` | The presentation mode as a `Mode`, the theme's name, and the names of the plugins on |
| `getBlockKindAt(path)` | What kind of block sits at a path, or `null` |
| `blockAt(at)` | The deepest block holding a byte (a list item's paragraph, a table cell), or `null` |
| `can(command, arg?)` / `isCommandActive(id)` | Whether a toolbar button should be enabled, and whether it should paint pressed (see [Toolbar commands](#toolbar-commands)) |
| `on(event, listen)` | Listens for what happens: `edit` hands you the `doc` after the write and its `changes`, and a replaced document is `load`. Returns the function that stops it (see [Events](#events)) |
| `getSearch()` | The find/replace controller (see [Driving search yourself](#driving-search-yourself)) |
| `view` | Where things are on screen (see [Screen geometry](#screen-geometry)) |
| `inserts` | The blocks the insert menus offer, plugin blocks included (see [Inserting Markdown at the caret](#inserting-markdown-at-the-caret)) |
| `getDiagnostics()` | The bug-report tooling (see [Diagnostics](consumer-guide/shipping.md#diagnostics)) |
| `reservedChords()` / `claims(event)` | Which shortcuts this editor consumes (see [Which shortcuts the editor consumes](#which-shortcuts-the-editor-consumes)) |
| `canImportImages` | Whether `onPasteImage` is installed |

And what you can write:

| Member | What it does |
| --- | --- |
| `select(input)` | Selects a caret's byte, a range, a block whole or table cells, scrolled into view first (see [Restoring a selection](#restoring-a-selection)) |
| `load(text)` | Replaces the document, clearing undo, and hands back the new `doc` (see [Loading another document](#loading-another-document)) |
| `setMode(mode)` / `setTheme(theme)` | Switches the presentation mode or the theme until the prop of that name next changes, so a wrapper re-rendering with the same prop keeps it |
| `insertMarkdown(md, options?)` | Inserts Markdown at the caret, or as a block of its own, exactly as pasting it would, less its last line ending (see [Inserting Markdown at the caret](#inserting-markdown-at-the-caret)) |
| `applyChanges(changes, options?)` | Writes changes another editor made, exactly as given, with no undo entry (see [Collaboration](#collaboration)) |
| `edit()` | Writes byte ranges of the document as one undo step, now or after a wait, and is refused with a reason if the author wrote over them meanwhile (see [`Draft`](plugin-api.md#draft-draftresult)) |
| `run(command, arg?)` | Runs an editor command by id, or a plugin's command, no keystroke involved (see [Toolbar commands](#toolbar-commands)) |
| `openMenu(menu, query?)` | Types a caret menu's trigger (and the query) at the caret and opens it, the way a shortcut or a toolbar button does; `false`, writing nothing, in a table cell, in reading mode, or for a menu this editor doesn't list |
| `openRows(action, range, anchor, pointer?)` | Opens a plugin's selection action rows over `range`, just under `anchor` (a rect, or a mark's `at`) or at it (a point), taking no focus. The rows take ArrowUp, ArrowDown and Enter from the caret, unless `anchor` is the `at` a mark's `hover` got: those leave every key but Escape to the caret until you call `takeKeys()` (see [Selection actions](plugin-api.md#selection-actions)). Hands back `{ isOpen, close(), takeKeys() }`, and tells `pointer` as the pointer comes onto the menu (`true`) and leaves it (`false`) |
| `importImages(files, place)` | Hands files to `onPasteImage` and lands what it answers as children of a box, at a slot, moving no caret and no focus: a toolbar's or a plugin's "add picture" (see [Image paste](#image-paste)) |
| `repaint(blocks?)` | Asks every listed plugin's `paint` again, for those blocks or every one on screen (see [Decorations](#decorations)) |
| `use(plugins)` | Swaps this editor's plugin list for a new one. Where the new list reads the text differently (a block type or an inline it adds or drops), it reads the document again, keeping the bytes and the undo history but not the selection. A list that only adds or drops paint, menus, commands or listeners keeps the selection too. Whatever a plugin you took off added goes with it. Called while a write is still running, it changes nothing and says so on `error`, and a dev build throws. If a plugin throws as the document is read again or as it starts, the editor goes back to the list it was running and says so on `error` |

### Reading the document and the selection

Before the members, two terms.

A **path** is the list of child indices that walks from the document root down to a block: `[3]` is the fourth top-level block, `[3, 0]` is the first child inside it. Only a few older members speak in paths (`getBlockKindAt`, the `placeholder` prop's block, the code-block hooks); everything else speaks in bytes.

**Virtual rendering** (aka windowing) means the editor only mounts the blocks near the viewport, which is why big documents stay fast. So a block can exist in the document and not in the DOM, and a member that targets one sometimes has to **reveal** it (scroll until it mounts) before it can act.

`doc: Doc`

The document as it stands. Its `text` is the Markdown you save, and its blocks read it as the editor does.

```ts
editor.doc.text; // '# Plans\n\nnap\n'
editor.doc.blocks.length; // 2, the top-level blocks
editor.doc.blockAt(10)?.type.name; // 'paragraph', the block holding byte 10
```

Each write makes a new `Doc`, and the one you held turns `current: false`, so read `editor.doc` again after an `await`.

`getBlockKindAt(path: number[]): AnyBlockKind | null`

Tells you what kind of block sits at a path, or `null` if nothing does (an out-of-range index, or the empty path, which is the document itself). Plugin blocks answer with their qualified name, `plugin/name`.

```ts
editor.getBlockKindAt([0]); // 'heading'
editor.getBlockKindAt([3]); // 'table'
editor.getBlockKindAt([3, 0]); // 'tableRow'
editor.getBlockKindAt([99]); // null
```

`selection: Selection | null`

The selection in document bytes, or `null` when the editor isn't focused. Reading mode has no caret, so there it's `null` unless a range is selected. It stays one object until the next write or selection change.

```ts
editor.selection;
// { anchor: 12, head: 40, from: 12, to: 40, empty: false, block: Block, cells: null }
```

`anchor` is where the selection started and `head` is where it ends, so a plain caret has the two equal (and `empty` true); `from` and `to` are the same two in order. `block` is the deepest block holding the head. While table cells are selected, `cells` names the table and the two corner cells by row and column (`[0, 0]` is the header's first cell), and `from` and `to` cover their text. A carousel with the selection's other end outside it, or selected from end to end, or a closed `<details>`, is taken whole, so that end reads as the box's own first or last byte and `block` is the box. While an image is selected whole, it reads a collapsed caret at the image's edge (its end, after a click): the next `insertMarkdown` or keystroke still replaces the image, and selecting that byte puts a caret back there without selecting the image again (an image that is a carousel's whole slide does get selected again).

### Restoring a selection

`select(input: SelectionInput): Promise<boolean>`

Selects in document bytes: a caret's byte, `{ anchor, head }`, `{ block }` to take a block whole, or `{ cells, anchor, head }` for a table's cells by row and column. Say, to restore the caret you saved for a document, or after swapping `source`. It's async because the target block may not be mounted yet; the call reveals it first.

```ts
const { anchor, head } = editor.selection!;
// later, after a reload or a source swap
const ok = await editor.select({ anchor, head }); // true when placed and in view
```

`true` means placed **and** in view. A block already on screen doesn't move; one off screen scrolls in just far enough to sit at the nearest edge. [The insert toolbar recipe](consumer-guide/recipes.md#recipe-an-insert-toolbar) uses this stash-and-restore to survive a focus-stealing button.

`false` never throws, and covers three shapes:

| Why it answered `false` | What happened anyway |
| --- | --- |
| The byte, block or cell isn't in this document (past its end, a block gone or read from another editor, a cell outside the table) | Nothing: no scroll, no focus steal, no state write |
| The block resolves, but its element never appeared | The scroll ran, but no caret landed |
| The caret placed, but the scroll could not settle it into view | The caret is placed; only the viewport ended up elsewhere |

The third shape also happens when your own scroll (`view.reveal`, say, or the find bar) fires before the selection settles: the newer target gets the viewport. Branch on it as "the viewport didn't end up where I asked", never as "nothing happened", or a fallback selection of yours will throw away a caret that landed fine.

In reading mode, which has no caret, a caret lands as focus on its block instead (a range still selects). A caret inside a closed `<details>` lands at the end of its title row, and the block stays closed.

While a successful `select` runs, the `selection` event only ever reports the selection it placed, so a host that saves the selection on every change saves the right one. It's usually one event, but don't count on the count. A `false` is the exception: its event can report the selection from before, so after a `false`, read `editor.selection` back instead of trusting the event.

### Placing the caret at a point

`view.posAt(point: { x: number; y: number }): number | null`

The byte a click at a viewport point would put the caret at, placing nothing. Hand it to `select` and the caret lands there, the way a click would. It's for a shell that owns UI beside the document (a margin, a gutter): you decide whether a click on your territory should go to the editor, the editor decides where the caret goes. `null` means the point is outside the editor's box or a click there would place nothing, so the click is still yours to handle. Your gutter sits outside that box, so bring the point's `x` inside it first. The dead-margin note in [Host scroll mode](#host-scroll-mode) ends in exactly this pair.

```ts
gutter.addEventListener('click', (e) => {
	const box = editor.element.getBoundingClientRect();
	const x = Math.min(Math.max(e.clientX, box.left + 1), box.right - 1);
	const at = editor.view.posAt({ x, y: e.clientY }); // 131
	if (at === null) openGutterMenu(e);
	else editor.select(at);
});
```

In reading mode there's no caret, so the block holding that byte takes focus instead (and becomes the editor's tab stop).

### Inserting Markdown at the caret

`insertMarkdown(md: string, options?: { placement?: 'caret' | 'below' }): Promise<boolean>`

Inserts Markdown at the caret the way a paste would. `md` is any Markdown string, `**hi**` or a whole table. One line ending at its end is the snippet's terminator, not a line break, so it isn't inserted: a code block or a table leaves the caret inside what went in, ready to type. Two line endings keep one, which goes in as a pasted line ending does. The usual caller is a toolbar button inserting a canned snippet; [the insert toolbar recipe](consumer-guide/recipes.md#recipe-an-insert-toolbar) is built on this call.

```ts
await editor.insertMarkdown('**hi**'); // true
await editor.insertMarkdown('| a | b |\n| --- | --- |\n|  |  |\n'); // true, and a table lands as a block
await editor.insertMarkdown('**hi**'); // false with no caret (reading mode, or focus outside the editor)
```

One call runs the whole paste route:

1. A live selection is deleted (a lone URL over text in one block links that text instead), then the text goes in the way a paste would pick: a table as a block, a one-liner inline at the caret, a list beside a list of its type as more of its items.
2. Where it lands as blocks, the listed plugins' paste rewrites rewrite it first (a plugin hook, see the [plugin guide](plugin-guide.md)).
3. Focus lands at the last place a caret takes in what went in (a code block's body, a table's last cell), and the whole thing is one undo entry.

The caret is read when you call, and the promise resolves once the edit has landed and the caret is placed, so `doc.text` after an `await` sees it. `false` means nothing changed: no caret in this editor, or reading mode. A caret parked between two blocks takes the insert as blocks there.

`placement: 'below'` is what the right-click "Insert block" rows do: an empty paragraph goes in after the top-level block holding the caret, and the text is pasted into it, so a sentence is never split around a new block. On an empty line, an empty item or an empty to-do it goes in right there instead. Inside a box whose type takes the insert as children (a carousel's slide), it goes in as the next child instead, with no paragraph. The paragraph and the insert are one undo entry. An `edit` listener hears the two as `insertBlock` and then `paste`, and on an empty line or inside such a box just the `paste`.

`inserts` lists the blocks those rows offer, in their order: an `id`, a `label`, an `icon` name, maybe some `keywords`, and `insert`, the Markdown to hand this call. On the code block and the table, `insert` is a function of a typed word (`/table 3x4`) instead, returning `{ markdown, detail }`; call it with `''` and hand over its `markdown` for the plain block. A plugin's block is in the list while this editor lists its plugin, so a `+` button or a menu of your own shows it without naming it. Hand its Markdown over with `placement: 'below'`: an entry such as `- ` is one line, and one line after text goes in as text.

### Toolbar commands

`run(command: string | Command, arg?: unknown): boolean`

Runs an editor command by id at the focused block, no keystroke involved. It's what a formatting button calls: the button means "toggle bold", not "press Ctrl+B", so a user who rebinds the shortcut moves it without silently rewiring your button. The command behaves exactly as it would from the keyboard: same edit, one undo entry, caret and selection left where the keystroke would leave them.

```ts
import { TOOLBAR_COMMANDS } from '@voithos-labs/aragonite';

editor.run(TOOLBAR_COMMANDS.toggleStrong); // true, the selection is now **bold**
editor.run('format.toggleStrong'); // same thing, by the raw id
editor.run('nope'); // false, unknown id, nothing changed
```

The ids you can pass:

- **`TOOLBAR_COMMANDS`** (exported from the package) has what a selection toolbar needs: `toggleStrong`, `toggleEmphasis`, `toggleStrikethrough`, `toggleCode`, `editLink`, and `setHeading`. Any other id in the exported `CommandId` union runs too (`history.undo`, `block.moveUp`, and so on); those just don't get a named constant.
- **`setHeading`, with a level.** The command behind `Mod+0` to `Mod+6`: `run(TOOLBAR_COMMANDS.setHeading, 2)` re-marks the focused prose block as a level-2 heading and `0` makes it a paragraph, which is what a heading picker calls. Over a selection spanning blocks it re-marks every text block the selection reaches and keeps the selection, as `Mod+2` does.
- **A plugin's command**, as `plugin/id` or as the command value itself (a plugin's `command`, see the [plugin guide](plugin-guide.md)), so you can fire a plugin's action without a keystroke. A block type's command with no argument runs on the nearest block at the caret whose type places it, or on each such block a selection across blocks covers.

`arg` is the argument a keymap binding would bake in (`{ chord: 'Mod+2', command: 'heading.cycle', arg: 2 }`), handed to the command as it is; a command that takes none ignores it.

What the boolean means:

- **`true` means the editor took the command, not that the edit has landed.** When the caret's block has a source open for editing (inline math's `$…$`, say, or a math or diagram block), in any editable mode, the editor saves that source first and the command lands a moment later, as its own undo entry. So read the outcome on the `edit` channel rather than polling `doc.text`.
- **`false` means nothing changed**, either for one of the reasons `can` lists just below, or because the command ran and found nothing it could write.

Two more things before you wire buttons:

- **`editLink` edits what the caret would go to.** On a link that's its card, and only in `'live'` mode, since every other editable mode already shows the URL (there `run` answers `false`, though `Mod+K` is still taken). A bare URL or a `<https://...>` one opens the same card, its URL in both fields: change the URL and the autolink follows it, change the text and it becomes an ordinary bracketed link showing that text. Beside a plugin widget that goes somewhere (a footnote reference, say) it shows the widget's source, in any editable mode.
- **Over a selection spanning blocks**, a format toggle rewrites every block the range touches (the first block's tail, each middle block whole, the last block's head) as one undo entry. It applies everywhere unless every block already carries the mark, in which case it removes it everywhere. Blocks that can't hold inline syntax (a code block, a thematic break) are skipped and the rest still change. A table joins by its cells: the range covers each cell whole, so the cells it lights up are the cells it marks.

`can(command: string | Command, arg?: unknown): boolean`

Tells you whether `run` would reach the command right now, which is what greys a toolbar button out instead of hiding it. It answers `false` in exactly these cases:

- an unknown id
- reading mode
- a block-scoped id with nothing focused
- a command the focused block doesn't run: a mark or Set heading in a code block, a diagram or a formula, or Set heading in a table cell
- the link editor where it would do nothing: outside live mode or at a caret on no link (unless the caret is beside a widget whose source it would show), or over a selection that crosses another construct
- a plugin command whose plugin this editor didn't list, or whose `when` says no
- the link editor while the selection spans blocks (a link lives inside one block)
- `history.undo` or `history.redo` with nothing to undo or redo (typing a letter and deleting it again counts as nothing). `run` still answers `true` for those two, since the editor always takes Mod+Z for itself rather than let the browser's own undo loose on the document

Across blocks `true` means reachable, not that it'll write (it may find no block that can hold the mark or the heading), so keep reading `run`'s boolean too.

```ts
// with a selection spanning two paragraphs
editor.can(TOOLBAR_COMMANDS.toggleStrong); // true
editor.can(TOOLBAR_COMMANDS.editLink); // false, a link can't span blocks
editor.can(TOOLBAR_COMMANDS.setHeading); // true, each paragraph takes the level
```

`isCommandActive(commandId: string): boolean`

Tells you whether the command's toggle reads ON at the caret or selection, which is what a toolbar paints a pressed state from. It's state, not permission, so a disabled button may still paint pressed.

```ts
// caret inside **bold**
editor.isCommandActive(TOOLBAR_COMMANDS.toggleStrong); // true
editor.isCommandActive(TOOLBAR_COMMANDS.toggleEmphasis); // false
editor.isCommandActive(TOOLBAR_COMMANDS.editLink); // true only in live mode, with the caret in a link
```

Two details:

- Over a selection spanning blocks it reports the range's coverage: `true` only when every block the range touches already carries the mark, the same reading the press uses.
- The link editor isn't a mark, so it reads its own state: `true` in live mode when the caret, or a selection lying wholly inside a link, sits in the link its card would edit. `false` for an id with no state of its own, and with nothing focused.

Ask both questions on the same `selection` event (it's cheap). [The selection toolbar recipe](consumer-guide/recipes.md#recipe-a-selection-toolbar) puts all three together.

## Events

Listen with `editor.on(name, listen)`, which returns the function that stops listening. Every position in a payload is in document bytes.

```ts
const off = editor.on('edit', ({ op, doc }) => console.log(op, doc.text.length));
// later
off();
```

| Channel | Fires | Payload |
| --- | --- | --- |
| `edit` | After every applied edit: a structural operation, a keystroke (each one, as it's written), an undo or redo, another editor's changes | `EditInfo`: `op`, its `detail`, the `doc` after the write, its `changes` and its `origin` |
| `selection` | Whenever the selection changes | `{ selection }`, a `Selection` or `null` |
| `focus` | As focus comes into the editor, and once it has left (a move between blocks is neither) | `true` or `false` |
| `load` | A whole document replaced the last: a `source` write or `load()`. No `edit` fires for it | `{ doc, generation }` |
| `mode` | After a `presentationMode` change | the `Mode` |
| `theme` | After a `theme` change | the theme name |
| `menu` | `true` when an editor-owned menu or popover opens and `false` when the last one closes; hide selection chrome meanwhile | `true` or `false` |
| `search` | When what the find bar shows changes; read `getSearch()` | none |
| `error` | On a failure the editor contained rather than threw | `EditorError` |

Events fire synchronously from wherever they happen. **An `edit` or `selection` listener may edit the document**: both fire once the write has landed. A write started while another is still being written is refused: nothing lands and `error` hears it.

A keystroke fires its `edit` as it's written, one per key. Undo still groups a burst of typing into one step, but `edit` doesn't wait for the burst to end. So if you save on `edit`, that's a save per keystroke: debounce your own, say a second after the last `edit`.

`changes` are cut down to the bytes that differ: one key in a long list reports that key, and an Enter in a numbered list reports the new item and the digits it bumped. So you can send them to another editor (a collaborator's, say) as they are. Now and then a change still spans a few bytes that stayed put, like the text between two words an undo put back on one line. To keep a position of yours where it belongs, a peer's caret for instance, move it through each edit with `mapPos`:

```ts
import { mapPos } from '@voithos-labs/aragonite';

let peerCaret = 12;
editor.on('edit', ({ changes }) => {
	peerCaret = mapPos(peerCaret, changes, 1); // 13 after a key typed at byte 4
});
```

One edit at a time, since each edit's `changes` count bytes as they stood before it. The third argument is the side the position takes when text is typed right where it stands: `1` puts it after that text, `-1` keeps it in front.

### Collaboration

To keep two editors in step, hand each one's `changes` to the other with `applyChanges`, and drop the write that comes back by its `origin`:

```ts
const RELAY = {};
a.on('edit', ({ changes, origin }) => {
	if (origin !== RELAY) b.applyChanges(changes, { origin: RELAY });
});
```

- The changes land exactly as given, with no undo entry, in reading mode too. The person's selection stays where it was in the text, and if they've gone to another field or another editor, their focus stays there.
- No diff at hand? Hand over the whole text: `{ from: 0, to: text.length, insert: next }`. The editor cuts it down to the bytes from the first difference to the last, so the caret, the selection and undo all stay. Do it one edit at a time: with two edits far apart, what's between them is replaced too, and a caret in there jumps to the end of it.
- Their `edit` names `applyChanges` and carries your `origin`, compared by identity. A draft's `commit({ origin })` carries one the same way, except on what its `insert` or `insertBelow` adds.
- A change that doesn't fit the document (past its end, out of order, overlapping, or splitting a `\r\n` or a character) throws and writes nothing.
- Called while a write is still open, from a `selection` listener inside it say, it throws too: you haven't heard that write yet.
- Called from an `edit` listener, or while an undo lands, the change waits for that write's caret and lands right after.
- While someone is composing a word with an IME (Japanese, Chinese, a phone keyboard), a change that reaches the block being composed waits until the word is done, and so does every change after it. You hear them land, then the word.
- Undo and redo take back only what the person wrote in this editor. A peer's text stays, even text written in the middle of theirs, so you don't need an undo of your own beside a peer.

So each `edit` you hear is in bytes after every change you handed over and every `edit` you heard before. That holds while your listeners write nothing from `edit`: a write made from an earlier listener is heard first by every later one.

**Showing the other people** is yours to draw, and a small plugin does it: [`view.pin`](#screen-geometry) holds each caret, and [`paint`](plugin-guide/decorations.md#decorations) tints what they selected. Between their messages it moves everyone past each write:

```ts
import { definePlugin, mapPos, type Pin } from '@voithos-labs/aragonite/plugin';

interface Person { anchor: number; head: number; color: string; pin: Pin }
const people = new Map<string, Person>();

const presence = definePlugin({
	name: 'presence',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		paint: (block) =>
			[...people.values()].flatMap(({ anchor, head, color }) => {
				const from = Math.max(block.from, Math.min(anchor, head));
				const to = Math.min(block.to, Math.max(anchor, head));
				const attrs = { style: `background: ${color}` };
				return from < to ? [{ type: 'mark', from, to, class: 'their-text', attrs }] : [];
			}),
		setup(editor) {
			editor.on('edit', ({ changes }) => {
				for (const person of people.values()) {
					const way = Math.sign(person.head - person.anchor);
					if (way === 0) continue; // its pin follows by itself
					// Text typed at either end of a selection stays outside it.
					person.anchor = mapPos(person.anchor, changes, way < 0 ? -1 : 1);
					person.head = mapPos(person.head, changes, way > 0 ? -1 : 1);
					person.pin.move(person.head);
				}
				editor.repaint();
			});
		}
	})
});
```

- Send a person's place after the changes it counts in. A `selection` can fire before its own write's `edit`, so hold it until that `edit` has gone out.
- On their message: store the bytes, call `pin.move`, then `editor.repaint()` if they have, or had, text selected.
- Give the caret line `pointer-events: none`, or it eats clicks on the text under it.
- `selection` is `null` with the caret between two blocks, and once the editor loses focus. Send nothing then, and they stay where they were.

If a CRDT such as Automerge holds the text between your editors:

- All of a call's changes count in the text before the call, as an `edit`'s do. Automerge's patches each count in the text the last one left, so take off what the earlier ones added. They can also come out of order after a change of your own, which `applyChanges` refuses: `Automerge.diffPath` gives them left to right, or sort `Automerge.diff`'s yourself.
- Merge and call `applyChanges` with no `await` between. A change worked out from older text can still fit, and then it lands in the wrong place without a word. If you have to wait, keep `const seen = editor.doc` first, and work the changes out again if `seen.current` has turned `false`.
- An empty document reads `'\n'`. So where your text is `''`, hand over `{ from: 0, to: 1, insert: '' }` right after the mount or the `load`. Otherwise the first Enter is reported past the end of your text.
- A change that waits isn't in `doc.text` yet, so don't compare the two texts right after a call.
- If a call throws, `load` your text. That costs the undo history and the caret. A plugin that throws on the new text fails the change without the call throwing: only `error` hears it, with `applyChanges` as its `context.op`. `load` there too, and if that throws as well, relay nothing until a `load` works.

**`error`** carries an `EditorError`, `{ origin, error, context? }`.

```ts
editor.on('error', (err) => err);
// { origin: 'link', error: Error('aragonite: blocked link with disallowed scheme: file:///notes.md'), context: { url: 'file:///notes.md' } }
// { origin: 'subscriber', error: TypeError(...), context: { plugin: 'admonitions' } }
```

`origin` is one of `subscriber`, `render`, `commit`, `command`, `clipboard`, or `link`, and `context` carries what's known for it:

| Origin | `context` |
| --- | --- |
| `render` | `path` of the block |
| `commit` | `op` and `path`; `op: 'input'` for a keystroke the editor rolled back, whose typed character it took off the screen too |
| `command` | `command` and `kind` when a built-in step a key runs threw; `command`, `plugin` and the block's `kind`, if it ran on one, when a plugin's command or its `when` threw or rejected |
| `clipboard` | `path` the paste was aimed at, when it was aimed at a range |
| `link` | `url` the editor refused |
| `subscriber` | nothing when one of your own handlers threw; `plugin` when a plugin's `setup`, paint, mark handler, menu or listener threw |

A plugin error raised while the editor mounts fires before a Svelte parent's `onMount` runs (the editor mounts first), so a listener added there misses it. Pass `onError` to hear those.

**`mode`** carries a `Mode` (its `name`, `'reading'` say, and whether it's `editable`) and **`theme`** the theme's name (`'light'`); neither fires at mount. Only plugin content that paints its own colors needs `theme`; anything styled through the tokens rethemes itself through the CSS cascade.

## Presentation modes

`presentationMode` dials one document from the raw side to the rendered side, and you can switch it at runtime like `theme`. Only what's shown changes: the bytes and the positions (the ones `selection` reports, say) are the same in every mode.

| Mode | What you see | Editable |
| --- | --- | --- |
| `'source'` (default) | Styled source, every marker visible but dimmed | yes |
| `'reading'` | Rendered, no markers, no caret | no |
| `'preview-block'` | Rendered, except the block holding the caret shows its source | yes |
| `'preview-inline'` | Rendered, except the construct under the caret shows its markers | yes |
| `'live'` | Rendered, markers never shown | yes |

**`'reading'`** is a rendered reading view, and it writes no bytes. Every edit is refused, whatever asked for it (your own `source` write still replaces the document, though, and another editor's changes through `applyChanges` still land). Switching into it counts as leaving the block the caret was in, same as clicking elsewhere: an edit still open there gets committed first, and an empty heading the caret sat in turns back into a blank line. So yes, the switch itself can emit `edit`. Markers are hidden, inline widgets (an image, a rendered emoji) draw, and list bullets and numbers show as rendered chrome (chrome: what the editor paints around the text, not bytes in the document). Blocks aren't `contenteditable` here, so there's no caret inside a block, the same deal as other reading views (Obsidian's reading mode has no caret either). The keyboard is the page's: Tab and Shift+Tab walk the document's links, footnote references and buttons, and the editor itself is one stop in that walk (the block you last clicked or jumped to, else the first one), the way any web page works. Safari's Tab skips plain links unless the reader turned on its "Press Tab to highlight each item" setting, and the editor leaves that choice to them. The arrows step from block to block (a block taller than the editor scrolls a line at a time until its end shows), and a click anywhere on a block (its text, its padding, a quote's bar) focuses that block without leaving a caret. That also means Shift+Arrow has no caret to move, so it selects nothing. Selecting is the mouse's job here, like on any page: a drag, a double click, a click then Shift+click, or select-all. Switch back out and the caret picks up where you were: on whatever reading mode last focused (the footnote you jumped to, the word you clicked), or where it sat before you switched in.

- Inert: typing, paste, cut, Enter and Backspace, undo and redo, block commands, checkbox toggles, drag handles, table structure edits.
- Still live: text selection, copy (the rendered text inside one block, the Markdown across blocks), scrolling, find (not replace), and links, which open on plain click since there's no caret to place.
- One more thing is live because it isn't an edit: a `<details>` block can be opened and closed, so a reader can actually read a collapsed section. That flip is view state (the source doesn't change, no `edit` event fires, nothing lands on the undo stack) and it's forgotten when you leave the mode, where the document's own `open` attribute is the truth again. A task checkbox stays inert by contrast, because toggling one would rewrite the document.

**`'preview-block'`** hides markers block by block, and everything is editable. Every block looks rendered except the one holding the caret, which shows its full styled source. Typing, splitting, merging, selecting, undo, and search all work exactly as in source mode.

- A container's chrome (a blockquote's border, a directive's gutter) isn't markers and never toggles, and a focused list item shows its own bullet or number as source while its sibling items stay rendered.
- A block with nothing behind its markers (a bare `# `, an empty fence) keeps them on screen wherever it sits, so it stays visible and editable.
- A click lands the caret on the content it hit, and the markers appear around it without shifting it.

**`'preview-inline'`** hides markers construct by construct, the Obsidian-style default: the thing under the cursor shows its syntax. Unfocused blocks look exactly like `preview-block`. Inside the focused block, each inline construct (bold, italic, strikethrough, inline code, links, image alt syntax) keeps its markers hidden until the caret enters it. Arrow or click into `**bold**` and the `**`s appear around the caret; leave and they fold back. Nested constructs reveal their whole enclosing chain, so the syntax you're editing is always fully visible, and a revealed construct is ordinary source text, so typing and undo behave exactly as in source mode.

- Whole-block syntax (a heading's `## `, code fences, escapes, hard line breaks) shows whenever its block is focused, as in `preview-block`, and a table reveals as a whole when it's focused rather than construct by construct.
- A focused list item keeps its bullet or number as rendered chrome here (`preview-block` shows it as source).

**`'live'`** is the rendered end that's still fully editable. Where `preview-inline` reveals the construct under the caret, live reveals nothing: `**bold**` renders as bold whether the caret is inside it or not, a heading with a word behind it shows no `## `, and a link shows its text with the destination out of sight. Everything a source-mode caret can do still works: typing, selection, `Enter`, `Backspace`, undo, search and replace, tables, drag handles, plugins. A few things do stay on screen, or show up for a moment:

- A construct with no content (a bare `# `, an empty fence) keeps its markers dimmed so the block stays visible and editable, and the first character of content folds them away.
- A keystroke that turns its block into another kind (a tab that makes a code block, `# ` that makes a heading) names the new kind at the block's corner for a moment, and a screen reader hears it once. The preview modes do the same.

Three things behave differently from what the screen might suggest:

- **Reading a link's destination.** The link card is the only place a URL shows in this mode. `Mod+K` with the caret inside a link, or "Edit link" in the link's right-click menu, opens it with focus in the URL field. The card holds the link's text too, and editing either one (or both) commits as one undoable step when you press Enter or click outside the card. Escape throws the edit away. A plain click on a link opens the same card beside a caret that stays the document's, unless you set `linkClick: 'plain'`, where the click follows the link instead.
- **Copy yields the source bytes** (`**bold**`, not `bold`), because the caret's offsets are the source's. A selection that cuts through a bold (or any format) carries it closed at its edges, so copying `ld an` out of `**bold** and` gives `**ld** an`, and a paste gives back what you cut. Reading mode is the exception inside one block: a selection there copies the rendered text, since there's no caret and nothing to paste back into. A range across blocks copies its Markdown in reading mode too.
- **Search matches the source bytes too**, so a query spanning a construct boundary misses what the screen appears to show: `beta gamma` finds nothing in `**beta** gamma`, where the bytes between the words are `** `. Matches inside a construct's own text work normally.

<details>
<summary>How live mode edits behind markers you can't see</summary>

Hiding every marker means one screen position can mean two raw offsets wherever a construct's delimiters sit. Live answers that with seven rules, which hold however the text arrives (a key, a soft keyboard, an IME, a paste):

- **A character typed at a hidden edge takes the format of the one before it.** At the end of `**bold**` the next letter is bold, and one character further on it's plain, the way a word processor does it; at the start of a line, the character after decides. A construct that never grows at its edges (a link) always takes the outside. A delimiter you type closes itself (`*`, `**`, `` ` ``, `~~`, and a plugin's `$`, except on an empty line, where `$$` would open a math block), typing the closer over its twin steps past it, and the next character after a closer you typed lands outside the construct.
- **A space keeps you inside what you're typing.** A closer can't follow a space, so the space goes past the hidden `**`, but the next letter brings it back in: typing `**two words` gives `**two words**`, not `**two** words`. One `→`, `End`, the closer, or the bold's own chord (`Mod+B`) takes you out, and the space stays where it is. Another chord takes you out too and arms its format for the next character, which lands after the bold.
- **Arrows always move.** There's no stop at a bold, italic or strikethrough edge, and the caret's shape (where the editor draws the caret) tells you what the next letter will be: bold inside the bold, plain past it. A code chip is the one exception. Its border is something you can see, so its edge has two caret stops, one in its padding and one 2px past the border, and the first `→` or `←` there moves the caret across the border before it moves through the text. A click lands on the side of the border it hit. Shift, Ctrl, Alt and Cmd arrows skip that stop.
- **A fresh start is plain.** `Enter` starts the new block plain, even in the middle of a bold word, and so does a click in the blank space past the end of a line. A click on the text, `Home`, `End`, a merge and collapsing a selection all land on text, where the character before the caret decides. Two exceptions: `End` on a line ending in a code chip lands past the chip, so the next letter types outside it, and `Home` and `End` next to a picture or a decoration land outside it ([Keyboard shortcuts](#keyboard-shortcuts) has where).
- **`Enter` inside a construct closes it and reopens it.** Splitting `**bold**` down the middle leaves two balanced constructs rather than one stranded delimiter in each half, and a split link carries its destination into both halves. Where no balanced rewrite shows what the screen showed (a code span whose reopened backticks would collide with its own, say), the split falls back to a plain byte cut.
- **A cut keeps the format of what's left.** For `Backspace`, `Delete`, a range delete, a cut, a drag, typing over a selection, and a paste alike, a bold (or italic, link, code span...) the cut went through stays on the half you kept, the way a word processor does it: delete from the middle of a bold word to past its end, and the start of the word stays bold. Text you type or paste over the selection takes the format of the character before it. A closer meeting an opener around nothing is dropped, and every cleanup is checked against what the two sides showed. In the rare spot where the run can't be closed (its closer would touch another run of the same character), the run goes and the text stays plain, so you never see a stray `**`.
- **The format toggles work at a collapsed caret.** `Mod+B`, `Mod+I`, `Mod+Shift+X`, and `Mod+E` over a selection wrap or unwrap it as always; at a caret they arm the format for the next thing you type or paste, a phone keyboard and an IME included (at the end of a bold, `Mod+B` turns the bold off for the next letter), which is what a mode with no visible delimiters needs. A selection ending on a space wraps the word and leaves the space beside it (a run closing against whitespace is no run at all), and a press whose wrap the screen wouldn't survive writes nothing rather than printing delimiters you can't see to delete. Deleting a format's last character takes the format with it, so the next character types plain.

Bytes only change where a rule above says so; a gesture that strands nothing writes exactly what source mode writes. One exception: `Backspace` at the very start of a `# ` with no heading text drops the construct, where source mode does nothing.

</details>

**The code rail.** Wherever a mode hides a fenced code block's fence, a small rail appears at the code box's top-right on hover or with the caret inside: the block's language (outside reading mode a click opens a picker over every language the editor's highlighters list, and Enter or a pick commits as a single undoable edit), a copy button, and whatever your app installed through `onRunCode` and `codeMenuItems` (see [Running a code block](#running-a-code-block)). A fence that has just taken the caret with no language opens the picker by itself, unless the caret arrowed in from a neighbouring block. The rail is the only way to reach an info string (the text after the opening fence that names the language) in those modes; source mode shows the fence itself and gets no rail.

The effective mode is reflected as `data-presentation` on the editor root (absent in source mode) and announced on the `mode` channel.

## Images and links

Five props deal with URLs: `resolveImageUrl` and `resolveLinkUrl` rewrite a raw URL at render time (resolve a relative path, map an app-internal scheme), `imageLoadPolicy` defers image loading, `imageCrossOrigin` loads an image in a CORS mode, and `onLinkActivate` takes over what happens when a link is activated. Two of these need more than a table row: the paste-an-image hook, and which URLs the editor will render at all. Pasting a URL over selected text makes that text a link, in any mode, while Paste as plain text pastes the URL itself.

A picture copies as a picture (Ctrl+C on a selected image, or its menu's "Copy image") only where the page may read it: one from your own origin, or one loaded in a CORS mode. Elsewhere Ctrl+C copies its Markdown and "Copy image" isn't offered. Answer `'anonymous'` from `imageCrossOrigin` for the URLs whose server sends CORS headers, and `null` for the rest: an image loaded in a CORS mode from a server that sends none doesn't load at all.

### Image paste

`onPasteImage` is the import hook for a paste carrying image files, and for image files dropped on the editor, which land where the drop puts the caret (on a box whose type takes children, such as a carousel, as children at the slot under the pointer, leaving the caret where it was). The editor hands you each image, you store it however your app stores assets, and you return the Markdown that stands in for it: a wiki-style embed, a URL, whatever your `resolveImageUrl` understands. Return `null` to skip that image.

```svelte
<Editor
	{source}
	onPasteImage={async (image) => {
		// image: { blob, mimeType, suggestedName? }
		const id = await uploadToMyStore(image.blob, image.suggestedName ?? 'pasted.png');
		return `![](https://cdn.example.com/${id})`;
	}}
/>
```

A plugin's own "add picture" button (or yours) reaches the same hook through `importImages(files, { into, slot })`. What it lands fires `edit` as a paste does, and a picture that can't land, or that your hook threw on, reports on `error` with `origin: 'clipboard'`.

**Installing the hook takes the whole paste.** The clipboard's `text/plain` isn't pasted alongside, and with no hook installed an image-bearing paste behaves like it would in an editor with no image support at all. The same goes for a drop: with no hook, or with no image among the files, the editor leaves the drop to the page, so a dropzone of yours around the editor still gets it. One exception: Safari may not say what kind of file is dragged until it's dropped, so there any file dropped on a box that takes children is the editor's, and one that isn't a picture lands nothing.

- **Once per image, in clipboard order, one undo entry.** The images are offered one after another and what they return lands as a single edit, so a single Ctrl+Z takes the whole paste back. In text they sit side by side. Where the paste lands between blocks (a gap, a selected block, an empty line), each image gets a block of its own.
- **Failure is skip-and-continue.** A hook that rejects on one image surfaces on the `error` channel with `origin: 'clipboard'`, and the remaining images still land. A hook that answers `null` for every image still consumes the paste; there's no `text/plain` waiting behind it.
- **The paste replaces the selection it lands on**, within a block and across blocks alike, like every other paste. The deletion runs only after your hook has answered, so a declined or failed import destroys nothing.
- **A paste that can't land says so.** If something rewrites the text the paste was made over before a slow hook resolves, or another document is loaded, the insertion is declined on the `error` channel (same `clipboard` origin) rather than dropping Markdown somewhere the user never pointed. A block scrolled out of view still takes it.

For the curious, where the Markdown lands when the document changes during a slow upload: where the paste was made, and that spot moves with its text. An edit above it pushes it along, and so do letters typed right at it, so what the user typed while waiting stays in front of the image. The caret goes to the image only if the user hasn't typed or moved since. A paste over a selection whose text changed mid-upload lands nowhere, and says so on `error` (`origin: 'clipboard'`). The Markdown is your own insert: no plugin's paste rewrite reads it, and its last line ending lands as `insertMarkdown`'s does.

### Running a code block

The editor runs nothing. `onRunCode` is the hook that says your app can: installing it puts a run button on every editable code block's rail (the code rail under [Presentation modes](#presentation-modes), so source mode has none, and reading mode shows no run button), and pressing it hands you the block. Everything after that is yours: the engine, the result, and where the output goes.

```svelte
<Editor
	{source}
	onRunCode={({ code, language, path }) => {
		// code: the fence body alone, never the fence lines; language: the info string's first
		// word ("py" for "py {1-3}"), the same one the rail shows, or "" for none; the whole info
		// string rides along as `info`. path: child indices from the document root to the block.
		runInMyKernel(code, language).then((out) => showOutputBeside(path, out));
	}}
	codeMenuItems={(request) => [
		{ id: 'clear', label: 'Clear output', run: () => clearOutput(request.path) },
		{ id: 'export', label: 'Export', run: () => exportCell(request), disabled: !canExport }
	]}
/>
```

`codeMenuItems` is the same idea for the rail's overflow menu. It is consulted each time a menu opens, so an item can read live state (a `disabled` item renders dimmed and refuses activation), and a host answering nothing renders no menu at all: the editor has no app-level actions of its own to put there. Neither hook reaches the document: a run is not an edit, fires no `edit` event, and creates no undo entry. Writing a result back into the document is an `insertMarkdown` or a `source` rewrite of your own.

### Which URLs render

The scheme check runs at render time, on whatever `resolveImageUrl` / `resolveLinkUrl` returned. A URL outside the admitted set renders inert: the image never loads and its widget is marked blocked, a link becomes an unlinked span, and the Markdown bytes are untouched either way. That blocked state isn't `imageLoadPolicy: 'placeholder'`, which defers loading an image the policy allows.

| Where     | Admitted schemes                         |
| --------- | ---------------------------------------- |
| `img` src | `http`, `https`, `data`, `asset`         |
| link href | `http`, `https`, `mailto`, `tel`, `xmpp` |

A URL with no scheme at all (relative, fragment) is admitted at both. So an `asset:` URL renders as an image but is refused as a link destination.

- **`asset:` is there for the desktop case.** Tauri's `convertFileSrc` yields `http://asset.localhost/…` on Windows and `asset://localhost/…` on macOS and Linux, so a shell whose local images all render on a Windows machine can have every one of them blocked on the other two. Both forms pass; test on each platform regardless. Tauri's asset protocol sends CORS headers, so `imageCrossOrigin` can answer `'anonymous'` for both forms.
- **A custom host protocol isn't admitted**, and the list isn't configurable (not yet, anyway). Images carrying a scheme your shell registers for itself render blocked, so map it to an admitted scheme inside `resolveImageUrl` (the check runs on what your resolver returns), or serve those bytes over the shell's own `http(s)` origin.

## Plugins

Plugins teach the editor new block and inline kinds. Writing one is the [plugin guide](plugin-guide.md)'s subject (with every method in the [API reference](plugin-api.md)); installing one is a prop:

```svelte
<script>
	import { Editor } from '@voithos-labs/aragonite/svelte';
	import { plugins } from './plugins'; // one array, declared once, shared by every editor
</script>

<Editor {source} {plugins} />
```

Each editor reads the plugins its own array lists, at mount, and again when you call `use(list)`. Nothing a plugin adds is shared between editors, so two editors on one page can list different plugins, or the same plugin with different options: call it with them, `toc({ maxDepth: 3 })`. A plugin an editor leaves out does nothing there, and its syntax reads as the plain Markdown it is. With no editor mounted, `grammar(plugins).parse(text)` from `/plugin` reads text as an editor listing those plugins would.

### Bundled plugins

Thirteen first-party plugins ship as packages of their own, one per plugin, named `@voithos-labs/aragonite-<plugin>` (plugins other people wrote are in the [plugin gallery](plugin-gallery.md)). Install the ones you want next to the editor:

```powershell
npm install @voithos-labs/aragonite @voithos-labs/aragonite-latex @voithos-labs/aragonite-toc
```

Each one releases with the editor and asks for exactly its version, so bump them together; npm refuses a mismatch. If a plugin still ends up with a copy of the editor of its own (a bundler that didn't dedupe, say), a dev build warns about it, since that plugin's blocks would quietly parse as plain Markdown. On React, Vue or plain JavaScript, most of them also have a `style.css` to import ([Mounting without Svelte](#mounting-without-svelte) says which). Then import them like any other plugin:

```ts
import { admonitions } from '@voithos-labs/aragonite-admonitions';
import { carousel } from '@voithos-labs/aragonite-carousel';
import { details } from '@voithos-labs/aragonite-details';
import { toc } from '@voithos-labs/aragonite-toc';
import { footnotes } from '@voithos-labs/aragonite-footnotes';
import { emoji } from '@voithos-labs/aragonite-emoji';
import { highlight } from '@voithos-labs/aragonite-highlight';
import { highlightOccurrences } from '@voithos-labs/aragonite-highlight-occurrences';
import { latex } from '@voithos-labs/aragonite-latex';
import { mermaid } from '@voithos-labs/aragonite-mermaid';
import { parrot } from '@voithos-labs/aragonite-parrot';
import { slashCommands } from '@voithos-labs/aragonite-slash-commands';
import { spellcheck } from '@voithos-labs/aragonite-spellcheck';
```

| Plugin | What it teaches the editor |
| --- | --- |
| `admonitions` or `admonitions({ convertAlertsOnPaste? })` | `:::name` directive callouts and native GitHub alerts (`> [!NOTE]` blockquotes) render as styled boxes |
| `carousel` | A `:::carousel Title` box of pictures, one per paragraph, shows them one at a time under its title, with arrows, dots and the alt text as a caption. Without the plugin it's the pictures stacked in a plain `:::` box |
| `details` | `<details>` or `<details open>`, a Markdown body and `</details>` on a line of its own become an editable collapsible section. The `<summary>` can sit after the tag, on the line under it, or be missing: its row then shows a dimmed "Details", and typing there writes one. An opening tag spelled any other way (a class on it, say) stays a plain HTML block |
| `toc` or `toc({ maxDepth? })` | A `[[toc]]` line becomes a live table of contents: every heading in the document, indented by level, each entry navigating to its heading on click or on Enter from the keyboard |
| `footnotes` | GFM footnotes: `[^label]: content` definitions render as an editable block, and `[^label]` references render as superscript numbers in first-reference order |
| `emoji` | GitHub `:shortcode:` emoji: a bare `:name:` renders as a glyph, with the literal `:name:` still in the source |
| `highlight({ renderer? })` | Fenced code highlights in its language: 24 common ones, eight with the page and each other one the first time a fence names it, or every highlight.js grammar if you opt in (**Code highlighting**, below). The code block's picker offers the ones it highlights. Without a renderer, code stays plain, which is also what an editor without this plugin shows |
| `highlightOccurrences` | Every occurrence of the word under the caret, the one you're on included, is highlighted across the document's prose blocks once you stop typing, as a view-only decoration, never a byte change. The plugin picks no color: style `.decoration-overlay.hl-occurrence` to see it |
| `latex` or `latex({ renderer?, blockLayout? })` | All three GitHub math forms through one injected engine: inline `$…$`, block `$$…$$`, and the fenced ` ```math ` form; without an engine each formula shows its source. `blockLayout` (`'split'` default, `'stacked'`, `'source'`) is how a block opens for editing, and each editor keeps its own renderings. With latex listed, the code block's picker offers `math` |
| `mermaid` or `mermaid({ renderer? })` | A ` ```mermaid ` fence renders as a diagram through an injected engine; without one, the fence renders statically (the source, styled). Each editor keeps its own renderings |
| `parrot` | A `%%parrot` line renders as an animated ASCII party parrot, with whatever follows the marker as its caption |
| `slashCommands` or `slashCommands({ entries?, exclude? })` | `/` at the start of a line or after a space opens a list of blocks to insert and headings to turn the line into |
| `spellcheck` or `spellcheck({ words?, onAddWord?, onRemoveWord?, dictionary?, hoverOpenDelay?, hoverCloseDelay? })` | Misspelled words in prose get a red wave (an English dictionary unless you pass your own), with their suggestions in the right-click menu, in the selection toolbar when the word is selected, and on a card the pointer opens by resting on the word (400 ms, or your `hoverOpenDelay`; it stays 300 ms after the pointer leaves, or your `hoverCloseDelay`). "Add to dictionary" shows when `onAddWord` keeps the word, and "Remove from dictionary" over an added word when `onRemoveWord` forgets it. The browser's own checker is off while it runs |

A few of them take options or need a word more.

**Admonitions.** Pass `{ convertAlertsOnPaste: true }` to rewrite pasted GitHub alerts to directive source instead of rendering them natively.

**Carousel.** Adding pictures goes through your `onPasteImage` ([Image paste](#image-paste)). Without it there's no `+`, and picture files dropped or pasted on a carousel aren't taken in. A picture by URL still works.

**Table of contents.** Headings inside blockquotes, lists and callouts are listed too, and following an entry changes no bytes, so entries work in every presentation mode. `maxDepth` (1 through 6, default 6) lists only the top levels, in the editor whose list holds it:

```ts
import { toc } from '@voithos-labs/aragonite-toc';

const plugins = [toc({ maxDepth: 3 })];
```

Two editors in one process can list different depths this way. At runtime anything that isn't a level from 1 to 6 lists every level.

**Footnotes.** A reference jumps to its definition on the click a link follows: a plain click in reading mode, Ctrl/Cmd+click while editing, or a plain click in live mode too if you set `linkClick: 'plain'`. Any other plain click opens the reference's source to edit. The definition's own `[^label]` marker is the way back, on the same gesture, and it lands the caret right after the first citation. Reading mode shows that marker as the reference's number, so the two match. In reading mode both are links a keyboard reaches with Tab and follows with Enter or Space, and the way back focuses that first citation, so Tab carries on from it; the editing modes give them no tab stop.

**Slash commands.** Type `/` at the start of a line or after a space and a list opens under the caret: every block the right-click "Insert block" menu offers (your plugins' blocks included), then Heading 1 to 3. Typing narrows it by label or keyword (`/td` finds the to-do list), Enter picks, and Escape closes it and leaves what you typed. On an empty line the block replaces the line. On a line with text, the `/query` goes and the block lands below it, except a heading row, which turns the line itself into a heading. It never opens in a table cell. Two built-in rows take a word after a space: `/code js` opens a fence tagged `js`, and `/table 3x4` makes three columns by four rows. A plugin's block can take one too, if its [insert row](plugin-api.md#insert-catalogue)'s `insert` is a function of the word. `Mod+/` types the `/` for you, and `run('slash-commands/open', 'table')` opens the list already narrowed, which is how a toolbar button or a touch UI gets there.

The two options:

- `entries` adds rows of your own, listed after the built-in ones. A row either inserts Markdown (`insert`) or runs a function (`run`, handed the pick and, if the row sets `takesArgument: true`, the word typed after a space). The `/query` stays until `run` writes through the pick (`pick.write(text)` or `pick.insertBlock(markdown)`). A `run` may be async: if it opens a picker and waits, the pick writes nothing once you've loaded another note, so a choice made after a note switch lands nowhere. A row whose id matches a built-in one hides that built-in, and yours shows up with your other rows.
- `exclude` hides built-in rows by id: `bullet`, `numbered`, `todo`, `quote`, `divider`, `code`, `table`, `h1`, `h2`, `h3`, plus whatever ids your installed plugins add to `inserts` (the bundled ones add `admonitions/admonition`, `carousel/carousel`, `details/details`, `latex/block`, `mermaid/diagram` and `toc/toc`).

Calling `slashCommands` with options again lays them over the first ones field by field. So `slashCommands({ entries: [stamp] })({ exclude: ['table'] })` still lists the stamp row, and `({ entries: [] })` is how one editor drops them. A row with both `insert` and `run`, or neither, is refused: the editor reports it (to `onError`, and on the `error` event) and runs the plugin on its defaults.

**Code highlighting.** The editor ships no grammars, so a fence paints plain until an editor lists `highlight`. Its engine, highlight.js, is an optional peer behind a `/renderer` subpath, the way the math and diagram engines below are:

```ts
import { highlight } from '@voithos-labs/aragonite-highlight';
import { highlightJs } from '@voithos-labs/aragonite-highlight/renderer';

highlight({ renderer: highlightJs() });
```

It highlights 24 common languages, the ones the code block's picker lists. Eight load with the page (JavaScript, TypeScript, JSON, bash, Python, HTML, CSS and Markdown), and the other sixteen are chunks of their own, fetched the first time a fence names one. Your bundler splits those chunks out of highlight.js, so serve them with the rest of your build. The colors come from the editor's theme, so there's no stylesheet to import. For every grammar highlight.js ships, pass `highlightJs({ languages: allLanguages })`, with `allLanguages` from `@voithos-labs/aragonite-highlight/languages`: each is still fetched only when a fence names it, and the picker lists them after the 24. A grammar of your own goes in `languages` too, and the package's README has the rest.

**Math and diagrams.** latex and mermaid render through injected engines that never ride the main bundle: each package has a `/renderer` subpath adapter, and its engine (`katex` / `mermaid`) is an optional peer dependency you install only if you use it.

```ts
import { katexRenderer } from '@voithos-labs/aragonite-latex/renderer'; // imports katex + its CSS
import { mermaidRenderer } from '@voithos-labs/aragonite-mermaid/renderer'; // dynamic-imports mermaid

latex({ renderer: katexRenderer });
mermaid({ renderer: mermaidRenderer });
```

Both renderers are optional; without one, each formula or diagram shows its source. The latex adapter imports `katex/dist/katex.min.css` on your behalf; no other setup is needed.

**Spellcheck.** The suggestions card opens from the keyboard too, once you bind `decorations.activateAtCaret` to a chord in `keybindings` (it has none until you do). Two editors share added words when you hand both the same `englishDictionary({ words, onAddWord })` as `dictionary`. The package's README has the rest: `localStorageWords(key)` for an app with nowhere to keep words, a dictionary of your own, the wave's two color tokens, and `misspellingAt` and `replaceWord` for a spelling menu you draw yourself.

## Theming

The module owns its CSS. Two stylesheets ship under `styles/`:

- **`editor.css`**: the structural rules. In a Svelte app the component imports it itself, so there's nothing to do. Anywhere else it comes inside the prebuilt `style.css` ([Mounting without Svelte](#mounting-without-svelte) has the import), along with every component's own styles. A bundled plugin's styles ship in its own package's `style.css`.
- **`editor-theme.css`**: the default token palette, light and dark. Import it for the default look, or replace it wholesale to retheme. It's the authoritative manifest, so read it for the exact token set and values rather than trusting a copy in a doc. This one included. Forget it on a page that declares no colors of its own and a dev build says so in the console.

No font ships, so the `--font-*` tokens resolve to whatever your page provides, or to their fallback stacks. (The showcase at aragonite.dev loads Inter and JetBrains Mono itself, in case you're wondering why it looks nicer than your first mount.)

You don't need a CSS reset for the editor, either. `editor.css` brings its own (margin, padding and box sizing, on the elements the editor renders), so it lays out the same on a page that has no reset at all. A rule your page puts on a bare element, like `button { margin: 4px }`, still reaches the editor's own buttons, same as it would in any component.

### Scope

Nothing is declared on `:root`. The tokens come in two tiers, and the tier decides where you override:

- **Host-chrome tokens** are your vocabulary, and the editor only reads them. A host with a theme system of its own declares the same names anywhere in its cascade (`:root` included) and the editor blends in with no bridge stylesheet. Leave one undeclared and the editor uses the built-in palette's value for it, in the mode its `theme` prop names. Want those built-in values for your own UI too (a surrounding toolbar, say)? Put the opt-in `aragonite-editor-theme` class on a wrapper, which declares the whole palette for everything inside it.
- **Editor-owned tokens** (the syntax and code palettes, the overlays, and the surfaces in the second table under [Theme tokens](#theme-tokens)) keep their defaults on `.editor` itself, so they render correctly with or without the class.

### Light and dark

Mode keys on `data-editor-theme` on the scoped element. Set the editor's `theme` prop (`'dark'` default, `'light'`, or any custom name); on an `aragonite-editor-theme` wrapper, set the attribute directly. Dark is the base, and `'light'` overrides only the tokens that differ. A host-chrome token you declare keeps your value whatever the attribute says, so in a themed host the mode of those is whatever your own theme applied.

The prop is live: changing it rethemes through the cascade, and plugin content whose colors an engine paints rather than CSS (a Mermaid diagram's SVG) is redrawn for the new theme.

### Overriding and custom themes

Three paths, by how much you want to change:

1. **Override individual tokens.** Host-chrome tokens: declare them anywhere in your cascade (`:root { --color-accent: #f90; }` reaches the editor, as long as no `aragonite-editor-theme` ancestor sits between and shadows it). Editor-owned tokens: declare them on `.editor` (or a narrower selector of yours) in a stylesheet loaded after `editor-theme.css`, so `.editor { --syntax-heading: #f90; }` wins. Per mode: `.editor[data-editor-theme='light'] { … }`.
2. **Add a named theme.** Define `.editor[data-editor-theme='solarized'] { … }` and pass `theme="solarized"`. The base block supplies fallbacks for any token the custom theme omits, so a partial theme overrides only what it names.
3. **Replace wholesale.** Skip `editor-theme.css` and ship your own token file scoped to `.editor`.

### Theme tokens

The role table below is the stable **host-chrome contract** (the first tier under [Scope](#scope)): the tokens the editor and its plugins read to blend into your app, named the way a host theme system names them.

| Role | Token(s) |
| --- | --- |
| **Font** | `--font-editor` _(the surface)_, `--font-code` _(what stays monospace whatever the surface is: code blocks, code spans, revealed source)_, `--font-ui` _(menus and popovers)_, `--editor-font-size` _(mode-independent; one value each)_ |
| **Radius** | `--radius-ui` _(controls)_, `--radius-surface` _(overlays, popovers)_ |
| **Surface** | `--color-bg` _(the page ground; menus, the find bar and the image toolbar paint on it)_, `--color-surface` |
| **Text** | `--color-text-secondary` _(body)_, `--color-text-primary` |
| **Muted** | `--color-ui-muted`, `--color-ui-dulled` |
| **Accent** | `--color-accent` |
| **Selection** | `--color-selection` |
| **Borders** | `--color-border` |
| **Error** | `--color-error` |

The editor supplies these host-family surfaces itself, in both modes, because a host vocabulary rarely names them. Override them at `.editor`; a `:root` declaration would lose to the default:

| Role            | Token(s)                                                          |
| --------------- | ----------------------------------------------------------------- |
| **Backgrounds** | `--color-bg-secondary`, `--color-bg-elevated`, `--color-bg-muted` |
| **Muted**       | `--color-text-muted`, `--color-ui-faint` _(the hover veil)_       |

**Every `--color-*` token has a light and a dark default** (the base block is dark, `data-editor-theme='light'` overrides it), so a read resolves in either mode. The font and radius tokens are the exceptions: mode-independent, declared once.

**`--color-selection` is a base three tints derive from.** The selection overlay, the search-match tint, and the block-reorder highlight are translucent tints of it at fixed alphas, so naming the one base moves all three and keeps their relative weights. Declaring an individual tint at `.editor` still wins over the derivation, if you want one of them somewhere else.

**The radii are partial by design.** The two tokens cover the corners a host theme has an opinion about: its controls and its elevated surfaces. Editor chrome whose corner is neither (a hairline focus ring, a scrollbar thumb, an inline-code pill) keeps a literal value.

**`--editor-font-size` is the type-scale root.** Headings, code, markers, and chrome are all `em`-relative, so overriding this one token scales the whole surface. In a themed host (no opt-in class) set it on any ancestor and it inherits straight in. Under `aragonite-editor-theme` the class declares `1rem`, which shadows any value from above it, so set it at `.editor` or below the class, or bridge it through a property of your own:

```css
.editor {
	--editor-font-size: var(--my-zoom, 1rem);
}
```

You can change it live, so a zoom control can just drive this token.

Outside this contract sits the editor's own visual language: the syntax and code-token palettes, the marker colors, the selection, search, and reorder tints (derived from `--color-selection`, above), and the surfaces windowing paints where blocks aren't mounted yet. Those are dark-based or mode-independent; read `editor-theme.css` if you mean to retheme them.

One corner of it you'll prob want anyway is inline code, which reads three tokens, overridden at `.editor` like the rest. `--syntax-code` is the code text (it defaults to the text around it), `--md-inline-code-bg` is the chip's fill, and `--md-inline-code-border` is its outline (transparent until you give it a color). The fill and the outline each have a light and a dark default.

The hint in an empty block (the `placeholder` prop) reads `--md-placeholder-color`. It follows `--color-ui-muted` until you set it at `.editor`.

The caret the editor draws (the `caret` prop) takes the color of the text it's standing in, like the browser's own caret does, so it's green inside a green link. Set `--md-caret-color` if you'd rather it be one color everywhere. It blinks every `--md-caret-blink` (`1.06s`, about the browser's own). Its shape shows the format the next letter you type will get, and the shapes stack, so bold italic is a slanted heavy bar:

- `--md-caret-width` (`1px`): the plain bar
- `--md-caret-strong-width` (`3px`): bold, a heavier bar growing right from where the plain one is
- `--md-caret-slant` (`-12deg`): italic, the bar leaning right like italic type, its foot staying put
- `--md-caret-strike-width` (`13px`): strikethrough, a 2px tick across the bar, just below its middle

Set any of these at `.editor`. Each width rounds to the nearest whole screen pixel (never under one), the way the browser's own caret does, so the bar stays sharp on a 125% display, where `1px` would otherwise smear across two. The bar the editor lays across a gap between blocks (the caret that sits between, say, a table and a code block, where there's nothing to type into) takes `--color-text-secondary` instead. A reader with reduced motion gets a caret that doesn't blink.

**A host-chrome token you leave undeclared takes the built-in palette's value** for the editor's `theme`, so a host that declares none still gets menus and a find bar that match the mode. The one exception is the text sitting on your page. With no `--color-text-primary` declared it keeps your page's own color, since the editor paints no background behind it and only your page knows what's readable there.

## Keyboard shortcuts

Two terms before the table. A **chord** is one key plus its modifiers, written as one string: `Mod+Shift+X` names one press. Chord strings put the modifiers in a fixed order (`Mod`, `Alt`, `Shift`) before the key's own value, single letters uppercased. **`Mod`** is the platform modifier: Ctrl on Windows and Linux, Cmd on macOS.

Shifted symbols aren't modeled: `Shift+1` reaches the editor as whatever symbol the keyboard layout produces, so bind digits and letters (`Mod+7`), never the shifted symbol.

This table is for a person reading it, and lists the bundled plugins' chords under their own families (a third-party plugin documents its own). An app building an accelerator map should read `editor.reservedChords()` instead (see [Which shortcuts the editor consumes](#which-shortcuts-the-editor-consumes)).

A few chords aren't in the table because no keymap holds them, so they aren't rebindable either:

- **The selection chords.** Shift+Arrow to extend a selection, `Shift+PageUp` / `Shift+PageDown` to extend it a screen at a time, `Mod+Shift+Home` / `Mod+Shift+End` (`Cmd+Shift+Up` / `Cmd+Shift+Down` on a Mac), and the repeated `Mod+A` escalation go through the cross-block selection code.
- **The caret keys.** The left and right arrows, the word keys (`Ctrl+←` / `→`, `Option+←` / `→` on a Mac), `Home` and `End`, each with or without Shift, plus `Mod+Home` and `Mod+End`. The editor moves the caret for these itself, so they land in the same spot on every browser:
  - A word key stops where the word delete (`Ctrl+Backspace`, `Option+Backspace` on a Mac) would, and `foo.bar` is three words everywhere.
  - `Home` and `End` go to the edge of the line you're on, a wrapped line included. Next to something you can't put a caret in, they land outside it: `Home` stops past a list item's or a footnote's marker and before a picture or a decoration that opens the line, and `End` goes past one that ends the line, but never past a line break.
  - `Mod+Home` and `Mod+End` go to the start and end of the block's text (the cell's, in a table).
  - Shift plus a word key, `Home` or `End` selects exactly what the matching delete would take.

  On a Mac, where Home and End scroll the page, the same moves are `Cmd+←` / `→` (with or without Shift) and `Cmd+↑` / `↓`. No built-in or plugin chord takes a caret key, though your own `keybindings` entry can ([Rebinding chords](#rebinding-chords) has how, and what it means for a table's column chords).

- **`PageUp` and `PageDown`.** They move the caret a screen up or down at its column, into whichever block is there, and over a selection they drop it where its moving end would go. On a Mac they scroll and leave the caret alone, like every other Mac text box.

Right-clicking any cell opens the table's action menu: "Edit link" first when you clicked a link, then cut/copy/paste, Row and Column flyouts (insert, move), the two deletes, and the column's alignment. Shift+F10 or the Context Menu key opens it from the keyboard. A table has no per-row or per-column grips: its one drag handle, in the editor's gutter, moves the whole table.

| Action | Chord |
| --- | --- |
| **Editing** |  |
| Bold (toggle strong) | `Mod+B` |
| Italic (toggle emphasis) | `Mod+I` |
| Strikethrough | `Mod+Shift+X` |
| Inline code | `Mod+E` |
| Edit a link | `Mod+K` (live mode: a link's or a bare URL's card; by a widget, its source) |
| Cycle heading level | `Mod+0`–`Mod+6` (0 clears, 1–6 set `#`–`######`) |
| Split a block | `Enter` (in a code block, inserts a newline) |
| Leave a code block | `Enter` on its empty last line (typing the closing fence there does the same) |
| Hard line break | `Shift+Enter` (in a heading, which holds one line, it splits as `Enter` does) |
| Code line break, no indent | `Shift+Enter` |
| Merge into the block before / after | `Backspace` / `Delete` (at the block's start / end; a word or line delete too) |
| Indent / outdent a list item | `Tab` / `Shift+Tab` |
| Check / uncheck a task item | `Mod+Enter` |
| Indent / dedent a code line | `Tab` / `Shift+Tab` |
| Insert a tab in prose | `Tab` (at a caret; over a selection it does nothing) |
| Indent / outdent a selection | `Tab` / `Shift+Tab` (its list items and fenced code lines) |
| Undo | `Mod+Z` |
| Redo | `Mod+Y` or `Mod+Shift+Z` |
| **Block reorder** |  |
| Move block up / down | `Alt+↑` / `Alt+↓` |
| **Find / replace** |  |
| Open find | `Mod+F` |
| Open find + replace | `Mod+H` |
| Next / previous match | `Enter` / `Shift+Enter` (in the find field) |
| Close search | `Esc` |
| **Tables** |  |
| Move between cells | `Tab` / `Shift+Tab`, arrow keys |
| Next row (or add one) | `Enter` (from the last cell, appends a row) |
| Line break in a cell | `Shift+Enter` (writes a `<br>`) |
| Insert row below / above | `Mod+Enter` / `Mod+Shift+Enter` |
| Insert column right / left | `Alt+Shift+→` / `Alt+Shift+←` (on a Mac, the cell menu) |
| Delete row | `Mod+Shift+Backspace` |
| Delete column | `Alt+Shift+Backspace` |
| Move row up / down | `Alt+↑` / `Alt+↓` |
| Move column left / right | `Alt+←` / `Alt+→` (on a Mac, the cell menu: `Option+←` / `→` move by word) |
| Move the whole table up / down | `Mod+Alt+↑` / `Mod+Alt+↓` |
| Cycle column alignment | `Mod+Shift+A` |
| Open the cell menu | `Shift+F10` / `ContextMenu` |
| Create a table | type a header row (`\| a \| b \|`), then `Enter` |
| **Clipboard** |  |
| Copy / cut a focused block | `Mod+C` / `Mod+X` |
| Copy / cut a selected image | `Mod+C` / `Mod+X` |
| **Images** |  |
| Resize a selected image | `Shift+←` / `Shift+→` |
| **Admonitions** |  |
| Cycle the admonition kind | `Mod+7` (in an admonition; needs `admonitions`) |
| Move from the title into the body | `Enter` (in the title; needs `admonitions`) |
| **Details** |  |
| Move from the summary into the body | `Enter` (in the summary; needs `details`) |
| **Mermaid diagrams** |  |
| Finish editing a diagram | `Mod+Enter` (in the diagram's source box; `Esc` cancels; needs `mermaid`) |
| Open the diagram's focus view | `Mod+M` (the diagram focused; `Esc` closes it; needs `mermaid`) |
| **Slash commands** |  |
| Open the list at the caret | `Mod+/` (types the `/` for you; needs `slashCommands`) |

**Typing a table into existence.** `Enter` in a paragraph holding just a header row of two or more cells (`| a | b |`) completes it into a table (delimiter, one empty body row, caret in the first body cell), and one undo gives you the row back. It needs the leading pipe, so `ls | grep foo` is left alone.

**Typing a divider.** `---`, `***` or `___` on a line of its own becomes a divider as you type the third character, and the caret moves to an empty line below it, no `Enter` needed.

**Enter with an image selected** breaks the line right after the image, as if the caret were there.

**A merge that wouldn't read back as one block is refused.** `Backspace` / `Delete` at a boundary joins the two blocks only where the joined bytes re-parse as a single block; otherwise the press moves the caret across the boundary and the document is untouched.

**The Editing rows assume a caret in ordinary block content.** Inside a table cell, `Enter`, `Tab`, and `Shift+Tab` mean what the Tables rows say instead (they're bound on the `tableCell` kind, which matters when you rebind them). `Alt+↑` / `Alt+↓` likewise move the caret's row rather than the block; the whole table moves among its siblings on `Mod+Alt+↑` / `Mod+Alt+↓`.

**Whole-block clipboard.** A block focused as a whole (a thematic break, a plugin diagram) has no text selection, so `Mod+C` / `Mod+X` copy or cut the block's own Markdown (cut removes the block; with a range across blocks selected, they act on the range instead), and the same chords on a selected inline image act on the image's source, with the picture beside it where the page can read it (see [Images and links](#images-and-links)). In reading mode copy works and cut degrades to copy.

### Rebinding chords

The `keybindings` prop rebinds (or disables, with `command: null`) chords that go through the keymap: the Editing, Block reorder, and Tables families above, and any chord a plugin kind adds.

```svelte
<Editor
	{source}
	keybindings={[
		{ kind: 'listItem', chord: 'Tab', command: null },
		{ kind: 'tableCell', chord: 'ArrowUp', command: 'table.deleteRow' }
	]}
/>
```

An override's `kind` scope takes a plugin kind too: hand it the plugin's block type itself (`{ kind: alert, chord: 'Mod+Shift+7', command: cycle }`, both values from the plugin). A bind reaches every surface the editor owns, including the ones with no focused block for a kind scope to apply to: the caret between two blocks, a block focused as a whole (a thematic break, a plugin diagram), and the document with nothing focused inside it. A disable unbinds the command and lets the press through to the page, undo and redo aside, as [Which shortcuts the editor consumes](#which-shortcuts-the-editor-consumes) explains. A built-in command you bind runs only in a block that already runs it: `heading.cycle` bound in a table cell does nothing there.

**Over a selection spanning blocks, a chord goes by what you bound it to.** If the key is bound to something that happens at a caret (splitting a block, a hard line break, a plugin command that asks for it), it first removes the selection, then does its thing where text typed over the selection would land: before the rest of the text the selection ended in, else on a line it emptied, else in an empty paragraph where the selection was. The binding that counts is the one in the block there, so a binding scoped to one kind works here too. A heading key and the indent keys act on each block instead and delete nothing: rebind the heading to `Mod+Alt+1` and that chord makes every paragraph in a selection a heading, while a disabled `Mod+1` leaves them alone, and a chord you bind to `list.indent` indents a selection's list items, like Tab.

**`Backspace` and `Delete` speak for every delete at a block's edge.** A word or line delete (`Ctrl+Backspace`, `Option+Backspace`, `Cmd+Backspace` and their `Delete` twins) or a phone keyboard's delete that lands at a block's start runs whatever plain `Backspace` is bound to there, and at its end whatever `Delete` is. So disabling `Backspace` stops all of them merging, and rebinding it rebinds all of them. In a table cell the chords move to the next cell over, like the plain keys do.

**`Mod+B`, `Mod+I` and `Mod+U` speak for the browser's own bold, italic and underline.** A script's `document.execCommand('bold')` over a selection inside one block runs whatever `Mod+B` is bound to, so disabling `Mod+B` stops that too. The browser's other formatting (a colour, a list, a link) leaves the text alone.

Scoping by kind is what makes the shared structural chords reachable, since a chord like `Tab` is bound separately on every kind that wants it. The first entry above frees `Tab` inside list items (for focus traversal in a form-embedded editor, say) and leaves `Tab` alone in code blocks and prose.

**Scope table chords to `tableCell`, not `table`.** Inside a table the cell holds the caret, so the cell's kind is what resolves a chord: `{ kind: 'tableCell', chord: 'Mod+Enter', command: null }` frees the insert-row chord, while the same entry scoped to `table` resolves against a block that never gets a keystroke and silently does nothing.

Two cell gestures sit outside the keymap entirely, because both depend on where the caret sits inside the cell rather than on the chord: arrow navigation between cells, and the two-press `Mod+A` (the cell's text, then the document). They aren't commands, so the two override directions are asymmetric:

- A **disable** can't reach them. `{ kind: 'tableCell', chord: 'Mod+A', command: null }` unbinds nothing (there was no binding) and the two presses keep working.
- A **bind** shadows them completely. The second entry above, `ArrowUp` bound to `table.deleteRow`, resolves first and the cell never navigates. That's the intended precedence (an explicit binding wins), but it means claiming an arrow or `Mod+A` for your own command takes the built-in gesture with it.

Disabling `Tab` or `Enter` for `tableCell` likewise leaves the cell with no way to reach the next cell or append a row, so scope those deliberately.

The Find / replace chords ignore `keybindings` and aren't rebindable today; `searchBar={false}` is the way to free them.

**The editor's own chords and plugins' yield to the caret keys** (the list's under [Keyboard shortcuts](#keyboard-shortcuts)). A caret key moves the caret on its platform, so no built-in or plugin binding takes one there, and on a Mac `Option+←` / `→` is the word key, which is why the table's column chords are Windows and Linux only. Your own `keybindings` entry overrides one, as it does for `Backspace`: bind `Alt+ArrowRight` to `table.moveColumnRight` for `tableCell` and a Mac moves the column again, at the price of the word key in cells. Up and down aren't on the list, so `Alt+↑` stays a block move.

**Plugin-global chords resolve last.** A plugin's command (see the [plugin guide](plugin-guide/commands.md#block-commands)) may claim a chord, and it resolves after every `keybindings` override, built-in kind chord, and built-in global chord, so a plugin chord never shadows a built-in binding, and `Mod+F` / `Mod+H` are reserved outright (a plugin claiming one is left out of the editor, and `onError` hears why). So a plugin's `Mod+B` fires on a thematic break (which binds no `Mod+B`) but yields to bold-toggle inside a paragraph.

### Which shortcuts the editor consumes

An app that registers its own accelerators needs to know what the document already takes. Ask the editor rather than keeping a copy. There are two questions here, so there are two methods.

`claims(event: KeyboardEvent): boolean`

Whether the editor takes this keystroke where it lands. It answers for the block the key is aimed at (the event's target, or whatever has focus for an event you built and never dispatched), and for any key, bare or chorded. That covers the block's own keymap and the containers around it, the editor's global chords, your `keybindings`, and the keys a block edits or moves through by itself: typing, deleting, the caret keys, the clipboard chords. In a field or a button of your own it's `false`. With nothing focused at all, undo and redo still go to the editor the user last touched, so that editor answers `true` for those two and nothing else. And while one of its menus is open (the block menu, an inline menu under the caret, an image crop), Escape is `true` too, since the menu closes on it, and an inline menu's arrows, Enter and Tab are `true` even where your `keybindings` freed them.

So with the caret in a paragraph, `Alt+←` is `false` on Windows and Linux (the column move only applies in a table, so your Back runs). In a table cell it's `true`. `Alt+F` is `false` there too, since nothing on Windows or Linux types it. On a Mac, Option+F types a character, so it's `true`. `Ctrl+→` is `true` anywhere there's a caret, since the editor moves by a word on it.

It reads the key with the editor's own normalization, so your handler doesn't re-derive the platform rule: Ctrl and Cmd give the same answer (a macOS `Ctrl+B` and a `Cmd+B` both mean `Mod+B`), and a CapsLock-uppercased letter matches its lowercase binding.

```ts
window.addEventListener(
	'keydown',
	(e) => {
		if (editor.claims(e)) return; // the document's, leave it
		runMyAccelerator(e);
	},
	{ capture: true }
);
```

`reservedChords(): ReadonlySet<string>`

Every modifier chord `claims` can answer `true` for somewhere, normalized. It's the union over every block kind, so a chord only a table binds is in it even if your document has no table, and it holds the text keys too (`Ctrl+←`, `Shift+Home`, `Mod+V` and the like). That makes it the input for an accelerator table or a settings screen that warns about clashes; for the keystroke in hand, ask `claims`.

```ts
editor.reservedChords();
// Set { 'Mod+B', 'Mod+I', 'Mod+Shift+X', 'Mod+E', 'Mod+K', 'Mod+Z', 'Mod+Y', 'Mod+Shift+Z', 'Alt+ArrowUp', 'Mod+F', 'Mod+H', ... }
```

The set is built on each call, so it reflects the plugins this editor listed and the `keybindings` you passed: a keymap chord you disabled globally drops out, one you bound appears, and turning `searchBar` off drops `Mod+F` and `Mod+H`. A per-kind disable doesn't drop a chord from the set (other kinds still take it), and neither does disabling a text key like `Mod+Z` or `Shift+ArrowUp`, which the editor takes anyway. `claims` follows a per-kind disable to the kind it's about.

**Modifier chords only, in the set.** Bare keys (`Enter`, `Tab`, `Escape`, the arrows, `Backspace`) never appear in it: a focused document owns them (except Tab in reading mode, which is the page's), and an accelerator table has no use for them. For a "what can I press here" help sheet, use the [shortcut table](#keyboard-shortcuts).

**A disable frees the command, and usually the press.** Some chords are taken even where they do nothing: `Mod+K` with the caret outside a link opens no card and still takes the press, so the browser's own `Mod+K` never runs. Disable a keymap chord like that and the press falls through to the page instead. Undo and redo are the exception. `{ chord: 'Mod+Z', command: null }` unbinds the command, but the editor still takes the press wherever it would have undone, and runs nothing, because the browser's own undo inside a `contenteditable` would rewrite the document behind the editor's back. So an app-wide `Mod+Z` of yours fires where `claims` says `false` (in a field of your own, say), and if you want the chord to act inside the document too, bind it to a command rather than disabling it. Reading mode runs nothing at all and splits the answer in two: the history chords stay taken there (a read-only document mustn't fall through to the browser's undo either), while a block's keymap chord is left to the page.

Two things the answer can't cover. It describes the chords the editor consumes, not the ones that reach it: a shell that resolves its accelerator first takes the chord before any handler runs (see [the webview section](consumer-guide/shipping.md#embedding-in-a-webview-shell)). And a chord the editor doesn't claim isn't thereby free: the browser's own editing chords still apply inside a `contenteditable`.

## Embedding in a host layout

Two props decide how the editor sits in your page: who owns the scroll, and what rides above the document.

### Host scroll mode

By default the editor root is the scrollport (the box that scrolls), and it fills the element you put it in. Give that element a height and the editor scrolls inside it. If the element holds more than the editor (a toolbar above it, say), make it a flex column too, and the editor takes whatever room is left.

`scrollMode='host'` is the embedded alternative: the root stops scrolling and grows to its content, and an ancestor of yours scrolls it. Reach for it when your page does the scrolling, or a shell of yours that stacks several documents in one scroller (a journal, a comment thread); an editor with a pane of its own doesn't need it. A default editor with no height anywhere grows with the document too, but it keeps every block mounted, which a long document will feel.

**Virtual rendering follows the scroll.** The editor windows against whatever actually scrolls it, so a large document inside a page-scrolled shell stays as fast as a standalone one. Windowing only turns on once a document is a few screens tall, so a small embedded entry never windows.

**The one trade is scroll anchoring.** Scroll anchoring is the browser keeping your view still when content above it changes height. It and windowing's own correction can't both hold one scroll position, so exactly one runs: while an embedded editor is windowing it corrects by hand and opts its subtree out of your scroller's anchoring; below that size it leaves anchoring to the browser. The catch is that late-sizing content in your own chrome above a windowing editor isn't compensated while the viewport holds only editor content, so size your chrome up front (or reserve its height) if that matters to you.

What your CSS has to provide:

- **Resolve the scroller before the editor's first use.** The editor finds the ancestor that scrolls it once, at first need. A shell that swaps its scroller in afterwards (a panel that expands, a wrapper replaced on a route transition) leaves the editor measuring against the wrong box. Settle the layout first, or remount the editor.
- **A clipping wrapper needs left padding.** Host mode drops the editor's own padding, and the drag handle sits in a gutter outside the block box. A wrapper with `overflow: hidden` and no padding clips the handle away entirely, so pointer drag-reorder silently disappears. Reserve at least `1.5rem` on the left, which is what the editor's own padding gives it. Keyboard reorder (Alt+Arrow) works either way.
- **The reading column's side inset belongs to the editor, not an ancestor.** Host mode drops the editor's own padding, so the inset that narrows the text column is yours to add, and where you put it decides whether the margin beside the text is clickable. On the editor element or the block list inside it, the editor claims the whole gutter and a click there lands the caret on the nearest line. On any ancestor, that band is your shell's: the click never reaches a surface the editor can claim, and the margin beside every line goes dead while looking like part of the document. If the band genuinely is your chrome, answer the click yourself and hand the point to `view.posAt` and then `select` ([Placing the caret at a point](#placing-the-caret-at-a-point)).
- **A drag autoscrolls whatever actually scrolls.** That's the nearest ancestor you made scrollable, or the page's own viewport when nothing between the editor and the document scrolls. One box it will never scroll is a fixed-height `overflow: hidden` wrapper: a reader can't wheel one back, so a drag that scrolled it would strand content out of reach. A programmatic reveal does move such a box, deliberately: it can put the block on screen and leave it there.

You'll see a `data-scroll-mode` attribute on the root in host mode. Don't style off it (it may start showing up in self mode too); style your own wrapper elements instead.

### The header slot

`header` is your own UI, rendered inside the scroll container above the first block: a document title, a properties panel, a tag row, chrome that belongs to the document rather than the app frame. It scrolls away with the document instead of pinning above it. In Svelte it's a snippet; from `createEditor` it's an element, in React a node, and in Vue the `header` slot ([Mounting without Svelte](#mounting-without-svelte)).

```svelte
{#snippet documentHero()}
	<h1>{title}</h1>
	<TagRow {tags} />
{/snippet}

<Editor {source} header={documentHero} />
```

- **The content is yours.** Links inside the slot follow your page's behavior rather than the editor's plain-click-edits policy, and a text field in the slot keeps its own keystrokes: `Mod+F` in a host title field opens your find, not the editor's. Same for styles. The editor's reset stops at the slot, so your elements keep whatever margins and box sizing your page gives them.
- **Height changes don't slide the document.** A slot that grows or shrinks while the reader is scrolled down is compensated, so the block they were reading stays where it was. At the top of the document, growth pushes content down, which is what a reader looking at the header expects. In host mode this follows the scroll anchoring rule above.
- **The find bar overlays the slot's top strip.** The bar rides the editor's top edge in both modes. In self mode that means it covers the header only at the very top of the scroll; in host mode, where the root never scrolls, it covers it whenever the bar is open.
- **A header taller than the viewport degrades.** At the top of the scroll it leaves the block list no room to intersect the viewport, so almost nothing mounts until the reader scrolls past it. Accepted rather than special-cased: a header that tall isn't what the slot is for.

### Where the find bar lives

By default the bar pins to the editor root's top edge. In self-scroll mode that reads as a document's own find bar, which it is. In host-scroll mode the root is a box partway down someone else's page, so the bar rides that box: it sits mid-page and scrolls out of sight with the document it searches, while the pane's own chrome, where a reader expects a find field, stays empty.

`searchBarAnchor` fixes that without giving up the bar. Hand it an element and the editor renders the same bar into it. Everything else stays the editor's: the component, `Mod+F` / `Mod+H`, Esc, the match navigation, and the caret restore that puts the cursor back where the search started. Only the DOM position moves.

```svelte
<div class="pane-chrome" bind:this={findBarSlot}></div>
<div class="pane-body">
	<Editor {source} scrollMode="host" searchBarAnchor={findBarSlot} />
</div>
```

- **The prop reads live.** `null` or `undefined` puts the bar back in the editor root, so an anchor that mounts with a panel and unmounts with it is fine. It has no effect while `searchBar` is `false`; that switch turns the whole feature off, chords included.
- **Placement inside the anchor is yours.** The editor treats the element as the box. The bar positions itself absolutely, so give the anchor `position: relative` (or another positioned ancestor) and a size; otherwise the bar resolves against whatever the page's layout offers next.
- **Two offsets move it.** The bar sits `--search-bar-top` below and `--search-bar-right` in from its box's top-right corner, `10px` each by default. Set them at `.editor` for the bar in the root, or on the anchor if you've moved it:

```css
.pane-chrome {
	--search-bar-top: 6px;
	--search-bar-right: 12px;
}
```

- **The bar keeps the editor's look.** The moved bar takes the current `data-editor-theme` and the editor's own tokens with it. When the editor sits under `aragonite-editor-theme` it carries that class too, so it keeps the built-in palette. In a themed host with no class, it picks up your host-chrome tokens from wherever the anchor sits, and any you leave undeclared follow `theme` like the rest of the editor. Your own overrides of the editor's tokens at `.editor` don't follow it, so if you've moved the bar, declare them on `.editor, .aragonite-editor-portal` instead.

## Building your own chrome

Everything in this section builds UI around the document (toolbars, popups, highlights, navigation) without touching its bytes. The worked examples built on these calls are on [the recipes page](consumer-guide/recipes.md).

### Decorations

Highlights, badges and folds that live and die with your app's state are a small plugin of your own with a `paint`, listed in the editor's `plugins`. `paint(block)` answers for one block, every position a document byte; the editor asks only about blocks on screen.

```ts
import { definePlugin } from '@voithos-labs/aragonite/plugin';

let stale: { from: number; to: number }[] = [];
const staleLinks = definePlugin({
	name: 'stale-links',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({
		paint: (block) =>
			stale
				.filter((link) => link.from >= block.from && link.to <= block.to)
				.map((link) => ({ type: 'mark', ...link, class: 'stale' }))
	})
});

stale = await recheck(); // your own state changed, the document didn't
editor.repaint(); // ask again now
```

`use(list)` adds or drops it later, and the caret stays where it was. The paint shapes and the caching rules are in the [plugin guide](plugin-guide/decorations.md#decorations).

A mark's `activate` (the keyboard's way into a hover definition, say) has no key until you give it one. Bind the built-in command in `keybindings`, `{ chord: 'Alt+Enter', command: 'decorations.activateAtCaret' }`, or call `run('decorations.activateAtCaret')` from your own UI; [Interactive marks](plugin-guide/decorations.md#interactive-marks-click-hover-and-the-keyboard) has the rest.

### Screen geometry

`view` answers "where is that, on screen?" in viewport coordinates, for positions in document bytes, the ones `doc` and `selection` use:

```ts
const block = editor.doc.blocks[3];
editor.view.boxOf(block); // DOMRect, or null while it isn't mounted
editor.view.boxesOf({ from: 120, to: 180 }); // [DOMRect, ...], one per line of text
editor.view.posAt({ x: 300, y: 412 }); // 131, the byte a click there would land on
await editor.view.reveal(block, { align: 'center' }); // true once it's on screen
const unpin = editor.view.overlay(badge, block); // your element, at the block's top-left corner
```

An overlay moves with its block through scrolls and edits, hides while a scroller inside the document (a carousel, a long code line) has its place out of view, and comes off at `unpin()` or once its block is replaced (typing inside it does that), so pin again on the block you read next. Keys and right-clicks inside it are yours.

`pin` holds an element at a byte instead, where the caret would be, and typing beside it doesn't take it off. It's made for somebody else's caret:

```ts
const caret = document.createElement('div');
caret.className = 'their-caret'; // width: 2px; height: var(--editor-pin-height); pointer-events: none
const pin = editor.view.pin(caret, 131);
pin.move(140); // they moved
pin.off(); // they left
```

- Give it an element you made yourself: the editor moves it into a layer of its own, which a framework that owns the node won't like. It's placed before the next paint, and `--editor-pin-height` on it is the caret's height there.
- Text typed right at the byte goes before the pin. So the end of a selection needs your own [`mapPos`](#events) with the side it leans to, then `move`.
- An undo doesn't put a pin back inside text it restores, and a block that moves (Alt+Arrow, a drag) leaves its pin where it was. `move` it from what you know.
- A byte past the end of the document is held hidden until the next `move`, so a caret may arrive ahead of its text.
- `load` and a new `source` take it off. The third argument is a function that hears it come off, whatever took it.

For notes in a margin of your own, `track` tells you when to look again:

```ts
const stop = editor.view.track(() => {
	const line = editor.view.boxesOf({ from: 120, to: 180 })[0];
	const top = line && line.top - column.getBoundingClientRect().top;
	return () => (note.style.top = `${top ?? -999}px`);
});
```

Your function runs right away, and again after anything that moves the text: a write, a block scrolling in or out, a resize, a picture or a font landing late. Read boxes in it and write in the function it returns, so ten notes don't lay the page out ten times. The editor's own scroll doesn't run it, since a note that scrolls with the text needs nothing. A column outside an editor that scrolls itself does, so listen for `scroll` on `editor.element` too.

To take the reader somewhere, `select(block.from)` lands the caret at the block's start and scrolls it into view, and `view.reveal(block)` scrolls it into view without moving the caret. `reveal` opens a closed `<details>` on the way; `select` leaves it closed ([Restoring a selection](#restoring-a-selection)).

### Driving search yourself

`getSearch()` returns the find/replace controller (`SearchState`), the same engine the built-in bar drives. Set the query and options (case sensitivity, whole word, regex), step through matches, replace one or all. The `searchBar` prop renders the built-in UI over that controller; set it `false` to drive search from your own chrome.

```ts
const search = editor.getSearch();
search.open();
search.setQuery('gamma');
search.setOptions({ caseSensitive: true });
search.matches; // [{ path: [2], start: 7, end: 12 }, { path: [5, 0], start: 0, end: 5 }]
search.activeIndex; // 0, and the editor has scrolled to it
search.next(); // activeIndex is now 1
search.setReplacement('delta');
await search.replaceCurrent();
await search.replaceAll();
search.close();
```

The getters are live, so Svelte chrome just reads them. Anywhere else, repaint your bar on the `search` event ([Events](#events)).

A replace that would turn a block drawn as a picture of its source (a diagram, a formula, a table of contents) into another kind of block is skipped. Its match stays in `matches`, and `replacedCount` counts only what landed.
