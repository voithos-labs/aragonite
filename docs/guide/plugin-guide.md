# Plugin Author Guide

This guide is for teaching the editor your own block or inline content. The authoring API comes from `@voithos-labs/aragonite/plugin`, plus `@voithos-labs/aragonite/svelte` for the parts typed with Svelte's types (the block factories, and the helpers that turn a Svelte component into a view). The package root, `@voithos-labs/aragonite`, is the embedding side, what a host app mounts the editor with, and your test suite imports from `@voithos-labs/aragonite/testing`.

Five neighbouring docs carry what this one doesn't:

- [directives.md](directives.md): the `:::name` directive grammar the [container walkthrough](plugin-guide/container-walkthrough.md) builds on.
- [consumer-guide.md](consumer-guide.md): embedding, theming, and events, the host app's side.
- [plugin-api.md](plugin-api.md): a catalog of every export named anywhere below, for checking a name is real.
- [plugin-testing.md](plugin-testing.md): testing what you build.
- [plugin-gallery.md](plugin-gallery.md): plugins other people wrote, and how to list yours.

This page is the first read: [a working plugin in fifteen minutes](#the-first-fifteen-minutes), then [what a plugin is](#what-a-plugin-is), [what draws it and where it runs](#what-draws-your-plugin-and-where-it-runs), [views](#views-what-you-read-what-you-own), and [what a plugin may and may not do](#what-a-plugin-may-and-may-not-do). The recipes live on pages of their own, one job each, so open whichever matches what you're building:

| Page | Reach for it when |
| --- | --- |
| [One process, many editors](plugin-guide/per-editor.md) | Your plugin keeps state per editor, listens for edits, or takes options that differ between two editors on one page |
| [Walkthrough: a `:::conspiracy` container end to end](plugin-guide/container-walkthrough.md) | Your block holds other blocks (a callout, a box with a title). It's the biggest worked example |
| [Teaching the parser](plugin-guide/parser.md) | Your type has to go ahead of a built-in that reads the same lines, cut a paragraph short, or complete a typed line into lines that must sit together |
| [Editable-content tiers](plugin-guide/editable-content.md) | You're picking how your block hosts editable content, or building a text block (block math's shape) |
| [Recipe: a render-primary block](plugin-guide/render-primary.md) | Your block is a picture (a diagram, a chart) that's edited through your own UI |
| [React and Vue blocks](plugin-guide/react-and-vue.md) | Your app is React or Vue, and you'd rather draw your blocks with its components |
| [Presentation modes](plugin-guide/presentation-modes.md) | Your block has to render right in reading, preview, or live mode, or owns a button that should go inert there |
| [Recipe: reading the rest of the document](plugin-guide/reading-the-document.md) | Your block or paint is built from the rest of the document, like a table of contents or footnote numbers |
| [Inline kinds](plugin-guide/inline-kinds.md) | Your syntax lives mid-paragraph (`:shortcode:`, `[^1]`, `$x$`) |
| [Decorations](plugin-guide/decorations.md) | You want to paint over content you don't own: highlights, ghost text, badges |
| [Block commands](plugin-guide/commands.md) | Your block (or the whole editor) needs keyboard shortcuts or commands |
| [Paste transforms](plugin-guide/paste-transforms.md) | Pasted text should turn into something else before it parses |
| [Recipe: a kind only a menu creates](plugin-guide/menu-only-kinds.md) | A block should come from a menu instead of being typed, and still survive a reload |

## The first fifteen minutes

All four import paths (`/plugin`, `/svelte`, `/testing` and the root) come with `@voithos-labs/aragonite` itself, so there's nothing else to install.

The parrot below draws itself with plain DOM, so it runs in every app the editor runs in: Svelte, React, Vue or no framework at all. Rather draw with your own components? `svelteBlock`, `reactBlock` and `vueBlock` turn one into a `draw` ([React and Vue blocks](plugin-guide/react-and-vue.md)), and everything else on this page carries over as is.

If you'd rather start from the finished thing, the plugin template is this exact parrot as a package: the build, a conformance test, a page to try it on, and CI that runs the check a plugin listing runs. One command makes you a copy, with the package named after its folder:

```bash
npm create @voithos-labs/aragonite-plugin@latest my-plugin
```

Keep the `@latest`, or npm may hand you a template it cached a few releases back. The new folder's README walks you from there, all the way to npm and the gallery. This page is how it works.

The plugin we're about to build is an homage to `curl parrot.live`: a line that starts with `%%parrot` renders as an animated ASCII party parrot, and any text after the marker becomes the parrot's caption.

Before the code, two terms everything below leans on.

A **block type** is what aragonite calls a kind of block. Paragraph is one, fenced code is one, and the parrot's about to be one.

A block's **text** is its exact source bytes, markers included. The editor saves a document by joining them (plus the blank lines kept between blocks) and nothing else, so whatever lands in a block's text is exactly what lands in the user's file.

**Two calls.** The rest of the guide keeps coming back to them, and so will you:

- **`lineBlock(spec)`** makes a block type that's exactly one line. `match` is a regex the whole line has to match, and its `text` group is the part the writer types (the parrot's caption); the rest of the line is marker. `draw` builds what the block looks like. What you get back is a plain value, so import it wherever you need it. A block that spans lines or holds other blocks has a maker of its own, `fencedBlock` or `container` ([The plugin unit](plugin-api.md#the-plugin-unit) lists them).
- **`definePlugin({ name, version, editor, contributes })`** packages it as one installable plugin. `contributes` returns the block types it brings, `version` is your plugin's own, and `editor` is the range of aragonite versions it runs on, npm style. [`definePlugin`](plugin-api.md#defineplugin) has the rest.

All of it together, the whole plugin minus its frames and its stylesheet (both come right after):

```ts
// parrot-plugin.ts
import {
	definePlugin,
	lineBlock,
	type Block,
	type TextDrawContext
} from '@voithos-labs/aragonite/plugin';
import { PARROT_FRAMES } from './parrot-frames';
import './parrot.css';

// One strip the CSS scrolls a frame at a time. The closing newline matters: a `pre` drops a
// trailing blank line, and a strip a row short steps a fraction off every frame.
const REEL = PARROT_FRAMES.join('\n') + '\n';
// The clip window's height, which is why every frame has to be the same number of rows.
const FRAME_ROWS = PARROT_FRAMES[0].split('\n').length;

const parrotLine = lineBlock({
	name: 'parrot',
	label: 'Party parrot',
	// The caption is whatever follows the marker, minus the spaces and tabs around it.
	match: /^%%parrot[ \t]*(?<text>.*?)[ \t]*$/,
	interrupts: true,
	sample: '%%parrot party responsibly',
	insert: { none: 'a toy, not a block anyone writes with' },
	draw(block, ctx) {
		const dom = document.createElement('div');
		dom.className = 'parrot-block';
		dom.style.setProperty('--parrot-rows', String(FRAME_ROWS));
		dom.style.setProperty('--parrot-frames', String(PARROT_FRAMES.length));

		const bird = document.createElement('div');
		bird.className = 'parrot';
		bird.setAttribute('aria-hidden', 'true');
		const reel = document.createElement('pre');
		reel.className = 'parrot-reel';
		reel.textContent = REEL;
		bird.append(reel);

		const caption = document.createElement('div');
		caption.className = 'parrot-caption';
		// The editor's element for the line: it shows while the caret is in the block.
		ctx.source.classList.add('parrot-source');
		dom.append(bird, caption, ctx.source);

		const show = (next: Block<never>, now: TextDrawContext) => {
			caption.textContent = next.body;
			caption.hidden = now.focused;
		};
		show(block, ctx);
		// A click on the caption lands on the letter clicked: its text is the block's text.
		return { dom, caret: caption, update: show };
	}
});

/** A `%%parrot` line as a dancing parrot: list `parrot` in an editor's plugins. */
export const parrot = definePlugin({
	name: 'parrot',
	version: '0.1.0',
	editor: '^0.11.5',
	contributes: () => ({ blocks: [parrotLine] })
});
```

Most of the spec reads the way it sounds. A few fields don't:

- `label` is what a screen reader and the block menu call your block.
- `sample` is Markdown holding one of your blocks. `check` ([plugin-testing.md](plugin-testing.md)) reads it and runs every check over it, which is why it's required.
- `insert` is your block's row in the insert menus (`{ label, icon, insert }`, the Markdown it puts in), or `{ none }` with the reason it has none. A toy parrot doesn't need a menu row, and writing the reason down makes leaving it out a decision rather than an accident.
- `interrupts: true` lets a `%%parrot` line cut a paragraph short, the way a heading does. Leave it off and the line joins the paragraph above it.

**Render.** The parrot is a **leaf**, a block with no child blocks (a container holds other blocks; [the walkthrough](plugin-guide/container-walkthrough.md) builds one). `draw(block, ctx)` runs once when the block mounts and hands back what it drew. The parrot's `dom` holds three things: the bird, the caption, and `ctx.source`.

That last one is the editor's own element for the line. The editor fills it and shows it only while the caret is in the block, and it gets everything a built-in text block has: a native caret, IME composition (typing through an input method, the way Chinese or Japanese is typed), undo, selection and clipboard. All you do is put it somewhere, and give it a class if you want to style it.

- `update` runs whenever something the drawing shows changes: the block's bytes, the caret coming or going (`ctx.focused`), the theme. The parrot's hides the caption while the source line shows and writes the new caption in when it doesn't.
- `caret` says where a click lands. The caption's text is the block's text (the `text` group), so handing over the caption element is enough: click halfway into the caption and the source opens with the caret on that letter. Leave it out and a click anywhere opens the source with the caret at the start of the text.
- The commit happens when the caret leaves, not per keystroke. Click in, type, arrow out: one undo entry, and the caption follows the new text.
- A line block is one line, so Enter ends it instead of typing a newline nothing could show you. Whatever sits after the caret becomes a paragraph below and the caret goes with it, same as in a heading.

The bird itself is ordinary **chrome** (a block's furniture, as opposed to its content): every frame stacked in one `<pre>` that CSS scrolls a frame at a time. If you ever give your chrome a button that shows on hover in the block's top-right corner (where the bundled diagram block keeps its toolbar), put `data-corner-control` on it. The find bar opens in that same corner, and the attribute is how it knows to move your button below itself instead of sitting on top of it.

The parrot half is the frames, the stylesheet, and the caption reading straight off `block.body` (the bytes the `text` group matched):

```ts
// parrot-frames.ts
// Frames 0 and 5 of the canonical ten. The full dance is in ./plugin-guide/parrot-frames.md;
// this is a guide, not an aviary.
export const PARROT_FRAMES = [
	String.raw`
                         .cccc;;cc;';c.
                      .,:dkdc:;;:c:,:d:.
                     .loc'.,cc::c:::,..;:.
                   .cl;....;dkdccc::,...c;
                  .c:,';:'..ckc',;::;....;c.
                .c:'.,dkkoc:ok:;llllc,,c,';:.
               .;c,';okkkkkkkk:;lllll,:kd;.;:,.
               co..:kkkkkkkkkk:;llllc':kkc..oNc
             .cl;.,oxkkkkkkkkkc,:cll;,okkc'.cO;
             ;k:..ckkkkkkkkkkkl..,;,.;xkko:',l'
            .,...';dkkkkkkkkkkd;.....ckkkl'.cO;
         .,,:,.;oo:ckkkkkkkkkkkdoc;;cdkkkc..cd,
      .cclo;,ccdkkl;llccdkkkkkkkkkkkkkkkd,.c;
     .lol:;;okkkkkxooc::coodkkkkkkkkkkkko'.oc
   .c:'..lkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkd,.oc
  .lo;,:cdkkkkkkkkkkkkkkkkkkkkkkkkkkkkkkd,.c;
,dx:..;lllllllllllllllllllllllllllllllllc'...
cNO;........................................
`,
	String.raw`

           .,,,,,,,,,.
         .ckKxodooxOOdcc.
      .cclooc'....';;cool.
     .loc;;;;clllllc;;;;;:;,.
   .c:'.,okd;;cdo:::::cl,..oc
  .:o;';okkx;';;,';::;'....,:,.
  co..ckkkkkddkc,cclll;.,c:,:o:.
  co..ckkkkkkkk:,cllll;.:kkd,.':c.
.,:;.,okkkkkkkk:,cclll;.ckkkdl;;o:.
cNo..ckkkkkkkkko,.;loc,.ckkkkkc..oc
,dd;.:kkkkkkkkkx;..;:,.'lkkkkko,.:,
  ;:.ckkkkkkkkkkc.....;ldkkkkkk:.,'
,dc..'okkkkkkkkkxoc;;cxkkkkkkkkc..,;,.
kNo..':lllllldkkkkkkkkkkkkkkkkkdcc,.;l.
KOc,c;''''''';lldkkkkkkkkkkkkkkkkkc..;lc.
xx:':;;;;,.,,...,;;cllllllllllllllc;'.;od,
cNo.....................................oc
`
];
```

```css
/* parrot.css */
.parrot {
	/* a terminal cell is about twice as tall as it is wide; prose line-height stretches the bird */
	font-size: 1.1em;
	line-height: 1.1;
	letter-spacing: 0.05em;
	/* one frame tall, in the reel's own rows so a step lands on the next frame exactly; the
	   em line is the same height for engines without lh (Safari before 16.4) */
	height: calc(var(--parrot-rows) * 1.1em);
	height: calc(var(--parrot-rows) * 1lh);
	/* wider than a phone column, and the editor root pans if it isn't contained; the bar
	   would sit across the bird, which is decoration rather than a pane to scroll */
	overflow-x: auto;
	overflow-y: hidden;
	scrollbar-width: none;
	/* decoration, not content: every frame is in the DOM and none of them belong in a copy */
	user-select: none;
	animation: parrot-hue 0.49s step-end infinite;
}
.parrot-reel {
	/* type and rhythm come from the box above, so its `lh` is this reel's row exactly */
	margin: 0;
	animation-name: parrot-reel;
	animation-duration: calc(var(--parrot-frames) * 70ms);
	animation-timing-function: steps(var(--parrot-frames));
	animation-iteration-count: infinite;
}
@keyframes parrot-reel {
	to {
		transform: translateY(-100%);
	}
}
/* parrot.live's seven, stepped rather than blended so every run of the dance looks the same */
@keyframes parrot-hue {
	0% {
		color: #ff5f5f;
	}
	14.286% {
		color: #ffc83d;
	}
	28.571% {
		color: #3fd97a;
	}
	42.857% {
		color: #5aa9ff;
	}
	57.143% {
		color: #ff6ad5;
	}
	71.429% {
		color: #3fd3d3;
	}
	85.714% {
		color: currentColor;
	}
}
@media (prefers-reduced-motion: reduce) {
	.parrot,
	.parrot-reel {
		animation: none;
	}
}
.parrot-caption {
	margin: 0.25em 0 0;
	font-weight: 700;
	cursor: text;
}
.parrot-source {
	/* the bytes, dimmed the way the editor dims a marker */
	opacity: 0.55;
	font-family: monospace;
	font-size: 0.9em;
	outline: none;
}
```

No script runs per frame, and `prefers-reduced-motion` parks the bird on its first frame for free. It does have to do one thing, like every block wider than the text column: scroll inside your own box (`overflow-x: auto`, same as a code block or a table). The editor root scrolls, so an uncontained block pans the whole page sideways and takes the prose with it. Your view also sits under the editor's own CSS reset, so a `<pre>` or a `<p>` in it starts with no margin or padding on any page, and `box-sizing` is `border-box`.

`parrot-plugin.ts` imports the stylesheet itself, so any bundler that handles CSS (Vite does, and so does every Svelte app) brings it along. A prebuilt build pulls it out into a `style.css` instead, the way the template's does, and a host imports that file next to the editor's own.

And the full ten-frame dance? Go see [parrot-frames.md](plugin-guide/parrot-frames.md) for the actual frames; not gonna put them all here.

**Install.** Pass the plugin to the editor's `plugins` prop: build the array once at module scope, then `<Editor {source} {plugins} />` ([The plugin unit](#the-plugin-unit) shows the wiring and why module scope matters). This exact parrot also ships as a package, `@voithos-labs/aragonite-parrot`, so if you're building your own, rename it before the two meet. In an editor running it, a `%%parrot` line now reads as your block type, named after the plugin and then the type:

```ts
editor.getBlockKindAt([0]); // 'parrot/parrot'
```

An editor without the plugin reads the same line as a paragraph, bytes untouched.

It dances through your `draw`.

![The parrot block, mid-party](./plugin-guide/parrot.gif)

**Verify.** `check` checks a plugin the way a plugin listing does: it installs it as an editor would, runs every check over your block type's sample and fails on anything the listing would refuse.

```ts
import { check } from '@voithos-labs/aragonite/testing';
import { parrot } from './parrot-plugin';

it('parrot conforms', async () => {
	await check(parrot);
});
```

For the parrot that's the install, then the round trip, copy, undo and the rest over its one sample ([the full list](plugin-testing.md#the-checks)). A few checks need a browser and come back `unchecked`. Your own tests and a look in the browser cover those.

That's the loop: describe the block, draw it, install it, verify it. Everything after this is the same four moves at more interesting shapes.

When yours works, publish it to npm with the `aragonite-plugin` keyword (an `aragonite-` name helps people spot it too), and the [plugin gallery](plugin-gallery.md#getting-your-plugin-listed) says how to get it listed. Started from the template? Its README walks through the first publish.

## What a plugin is

A plugin teaches the editor new block types that parse, render and save alongside the built-ins. A block type is a value one of three makers builds: `lineBlock` for one line, `fencedBlock` for a block between fence lines, `container` for a block that holds other blocks. The spec you hand a maker says how the block reads from its lines, how it's edited and how it draws, and the plugin lists the type in `contributes`. That's what the quickstart above did. A shape no maker covers is a request for a maker.

### The plugin unit

**`definePlugin({ name, version, editor, contributes, defaults?, validate?, needs?, conflicts? })`** checks the spec when you define it and returns a plugin value. The name is a lowercase first letter followed by letters, digits and hyphens, and it names every block type the plugin makes (`callouts/callout`). `editor` is the npm range of editor versions the plugin runs on. `contributes(options)` is called by each editor that lists the plugin, with that editor's options, and returns what the plugin adds there: block types, inlines, commands, paint, paste rewrites, and a `setup(editor)` for the rest ([One process, many editors](plugin-guide/per-editor.md#one-process-many-editors)).

Install by listing values in the editor's **`plugins` prop**:

```svelte
<script lang="ts">
	import { myPlugin } from './my-plugin';

	const plugins = [myPlugin];
</script>

<Editor {source} {plugins} />
```

- **Each editor reads its own list.** Nothing a plugin adds is shared between editors, so two editors can list different plugins, or the same one with different options: `myPlugin({ depth: 2 })` is the same plugin with those options laid over its `defaults`.
- **The prop is also the enablement set.** A plugin an editor leaves out does nothing there: its syntax reads as the plain Markdown it is, and its commands, paint and paste rewrites never run. No prop runs no plugins.
- The host's `use(list)` changes the list later.
- With no editor mounted, `grammar(plugins).parse(text)` reads text as an editor listing those plugins would.

### What is stable, what is not

The API is going to freeze, and you deserve to know which half of it has settled already.

- **The model, settled.** A plugin is a value, each editor reads its own list, a block type comes from a maker and an inline construct from `inline`, `mark` or `markerPair`, and every position you read or write is a document byte. The exact shapes those calls take (a spec field, an argument) can still change before the freeze, and freeze with everything else at the public release.
- **Pre-freeze, still moving.** The details: each maker's spec, the drawing contexts, paint, menus, paste rewrites and the grammar helpers. The [API reference](plugin-api.md) labels each such section _(pre-freeze / unstable)_, and they all freeze at the public release.

Breaks follow a schedule you can pin a peer range to:

- Until 0.12.0, any release may break the plugin API.
- From 0.12.0 until 1.0, breaks land only in minor releases, so a plugin that peers on `^0.12.0` keeps working through every 0.12 patch.
- After the freeze at 1.0, a breaking change to a frozen surface rides a **major** version, and additive needs ship as **minors**.

A break is anything the changelog files under its breaking entries for plugins.

The checks keep the same schedule. [`check`](plugin-testing.md#checking-a-plugin-value-check) and `aragonite-plugin-check` come with the editor, so your plugin is held to the checks of the editor it's installed beside. A new check, or one made stricter, is a break like any other, and lands in a minor. So a plugin that peers on `^0.12.0` and passes keeps passing through every 0.12 patch.

One exception: a check that stops a plugin corrupting a document can't wait for a minor. It may land in a patch as **advisory**: its row is reported and the run still passes. It fails from the next minor, so fix it or [excuse it](plugin-testing.md#excuses) before then.

## What draws your plugin, and where it runs

Two shapes draw everything a plugin puts on screen.

- **A block type draws through its `draw`**, the function its maker takes. It gets the block and the editor's own elements to place (the text as `ctx.source`, child blocks as `ctx.children`) and hands back the DOM it built, no framework involved. `svelteBlock` (from `@voithos-labs/aragonite/svelte`), `reactBlock` and `vueBlock` (from `@voithos-labs/aragonite-react` and `-vue`) make a `draw` from your own components ([React and Vue blocks](plugin-guide/react-and-vue.md)).
- **Everything else draws through a `PluginView`**: an inline widget, a painted widget or badge, and a caret menu's row. It's a plain function, `(target, props) => ({ update?, destroy? })`, that fills an element the editor made for it ([Rendering it as a widget](plugin-guide/inline-kinds.md#rendering-it-as-a-widget) walks one through). Already writing Svelte? `svelteView(Component)`, also from `/svelte`, turns a component into one for any of those slots.

Which apps can run your plugin follows from that. An app whose bundler compiles Svelte (a Svelte app, say) compiles the editor from source, along with your components. An app whose bundler doesn't (most React, Vue and plain JavaScript apps) runs a prebuilt copy with its own Svelte compiled in, and a Svelte component of yours can't run on that copy's Svelte. So:

| Your plugin draws with | It runs in |
| --- | --- |
| Plain DOM (a block type's `draw`, widgets, paint, menu rows), or nothing at all (syntax, commands, paste rewrites) | Every app |
| React or Vue components, through `reactBlock` or `vueBlock` | Every app with that framework installed |
| Any Svelte component | An app whose bundler compiles Svelte (a Svelte app, say) |

The bundled plugins run everywhere, since each one's prebuilt build is compiled against the editor's own copy of Svelte. That copy sits on the editor's `runtime/svelte` subpaths, which are for the bundled plugins only: they carry just the bits of Svelte those plugins use, and that list moves whenever they do. A plugin of yours that should run everywhere draws with plain DOM, the way the parrot does. Mount a Svelte component of yours in an app that doesn't compile Svelte, and it fails the way any throwing view does: a block shows a "block failed to render" notice above its source, a widget shows just its source. In a dev build the notice and the console name the cause: the component was compiled against a different copy of Svelte.

## Views: what you read, what you own

Everything the editor hands your plugin to **read** is a snapshot in document bytes: `editor.doc` (a `Doc`), its `Block`s and their inline `Piece`s. None of them has a setter. You change the document one way, through a write: `editor.edit()` hands you a `Draft`, you `replace` byte ranges (or set a block's `data` or `body`), and `commit()` lands it as one undo step. A **commit** is an edit the editor records as one undoable step.

A `Doc` is one version of the document. A write makes a new one, and the old one's `current` turns false, so read `editor.doc` again after an `await`. A `Draft` holds its ranges against the text as it stood when you opened it: if the author types inside one meanwhile, the commit comes back refused (`moved`) rather than writing over them.

What you **own** is your plugin's state: the variables `contributes` closes over, one set per editor, and the DOM your `draw` builds. Your drawing reads the block it's handed and writes through the editor; the document never reads your DOM back.

## What a plugin may and may not do

**An editor plugin isn't an app plugin.** If you're extending an app that embeds aragonite, that app almost certainly has a plugin layer of its own, and the two own different halves:

| Layer | Owns |
| --- | --- |
| **aragonite plugins** | Anything touching the document or the editing surface: block types, grammar, paint, commands over the document, presentation |
| **The embedding app's plugins** | Anything touching the app: ribbon, sidebar, status bar, settings tabs, modals, the command palette UI, the vault, sync |

Vault-wide indexing sits on the app's side of that line: aragonite hands you the raw material (`on('edit')` and `grammar(plugins).parse`) and never the index. It's not simply "editor = view", though. Derived state over the _one_ document you're editing (a table of contents, footnote numbering, the tasks in this note) is an editor plugin's to build, which is why a block type or a paint can say what it reads of the document ([the document recipe](plugin-guide/reading-the-document.md)).

Everything the sections above show is fair game. A plugin **may not**:

- Treat its DOM as authoritative. The document's bytes always win, and every block you're handed is read-only ([Views](#views-what-you-read-what-you-own)).
- Write against a block read before a change. Read `editor.doc` again, or open the `Draft` first and let its commit refuse what moved.
- Write from inside a question the editor is asking (`when`, `accepts`, `rows`, `capture`, a paste rewrite). That write is refused as `busy`.
- Intercept loading or typing, or rewrite the whole document from a paste. The paste hook sees the clipboard text, never the load path or keystrokes. A whole-document migration is the host's: read `doc.text`, transform the Markdown, and `load` the result.

Most of that is enforced by **shape**: the makers and the `Editor` never hand you a way to make the disallowed move. The rest is enforced by **dev-mode checks that are stripped from a production build**, so a plugin developed against a production build gets no signal whatsoever. **Develop against a dev build.**

### Misuse outcomes

What each mistake does in each build:

| Misuse | Dev build | Production build |
| --- | --- | --- |
| A drawing throws while rendering | Contained as a failed-block fallback plus an `error` event | Same containment (the boundary ships in production) |
| `contributes` throws | Reported to `onError` and the `error` event; the plugin is left out of that editor | Same |
| `validate` refuses the options, or throws | Reported; the plugin runs on its `defaults` | Same |
| `setup` throws | Reported; what that `setup` attached goes, and the plugin's block types, commands and inlines still run | Same |
| The editor is outside your `editor` range | Reported as `version check`; the plugin runs anyway | Not checked |
