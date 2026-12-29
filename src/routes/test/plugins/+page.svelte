<script module lang="ts">
	import { highlight } from '@voithos-labs/aragonite-highlight';
	import { highlightJs } from '@voithos-labs/aragonite-highlight/renderer';
	import { allLanguages } from '@voithos-labs/aragonite-highlight/languages';
	import { calloutPlugin } from './callout/callout-plugin';
	import {
		DEMO_ADMONITIONS,
		DEMO_CAROUSEL,
		DEMO_DETAILS,
		DEMO_EMOJI,
		DEMO_FOOTNOTES,
		DEMO_HIGHLIGHT,
		DEMO_HIGHLIGHT_OCCURRENCES,
		DEMO_LATEX,
		DEMO_MERMAID,
		DEMO_PARROT,
		DEMO_SLASH_COMMANDS,
		DEMO_TOC
	} from '../../demo-plugins';
	import { memoPlugin } from './memo/memo-plugin';
	import { docStatsPlugin } from './doc-stats/doc-stats-plugin';
	import { chordCountPlugin } from './chord-count/chord-count-plugin';
	import { ghostTextPlugin } from './ghost-text/ghost-text-plugin';
	import { foldPlugin } from './fold/fold-plugin';
	import { blockBadgePlugin } from './block-badge/block-badge-plugin';
	import { simMarkPlugin } from './sim-mark/sim-mark-plugin';
	import { simIslandPlugin } from './sim-island/sim-island-plugin';
	import { wikiEmbedPlugin } from './wiki-embed/wiki-embed-plugin';
	import { tagsPlugin } from './tags/tag-plugin';
	import { wikiLinksPlugin } from './wikilinks/link-plugin';
	import { inlineLinkPlugin } from './inline-link/link-plugin';
	import { inlineKeyPlugin } from './inline-key/key-plugin';
	import { highlightPlugin } from './highlight-mark/mark-plugin';
	import { anchorPlugin } from './comment-anchor/anchor-plugin';
	import { versionsPlugin } from './versions/versions-plugin';
	import { chipsPlugin } from './chips/chip-plugin';
	import { tagMarks, tagMenu } from '../../../../examples/showcase/tag-marks';
	import { docLinkMenu, docLinkMenuPlugin } from './inline-menu/doc-link-menu-plugin';
	import { heldCommitMenuPlugin } from './inline-menu/held-commit-menu-plugin';
	import { drawnPlugin } from './drawn/drawn-plugin';
	import { foldsPlugin } from './folds/folds-plugin';
	import { shrinkPlugin } from './shrink/shrink-plugin';
	import { fenceLinesPlugin } from './fence-lines/fence-lines-plugin';
	import { outlinePlugin } from './outline/outline-plugin';
	import { noteNumbersPlugin } from './note-numbers/note-numbers-plugin';
	import { noteRefsPlugin } from './note-refs/note-refs-plugin';
	import { followKeysPlugin } from './follow-keys/follow-keys-plugin';
	import { draftWriterPlugin } from './draft-writer/draft-writer-plugin';
	import { alertsPlugin } from './alerts/alerts-plugin';
	import { pinsPlugin } from './pins/pins-plugin';
	import { asidesPlugin } from './asides/asides-plugin';
	import { stripPlugin } from './strip/strip-plugin';
	import { admonitions } from '@voithos-labs/aragonite-admonitions';
	import './asides/asides.css';
	import './strip/strip.css';
	import '../../../../examples/showcase/tag-marks.css';
	import type { PluginsProp } from '#lib';

	// docStatsPlugin and chordCountPlugin are bare entries, so they run on their defaults.
	const basePlugins: PluginsProp = [
		calloutPlugin,
		DEMO_DETAILS,
		DEMO_LATEX,
		DEMO_ADMONITIONS,
		DEMO_MERMAID,
		memoPlugin,
		docStatsPlugin,
		chordCountPlugin,
		DEMO_TOC
	];

	// Seeds that run on their own plugins alone; under `asides` and `admonitions-alone` the value is
	// the one thing that turns the directive grammar on.
	const SEEDS_WITHOUT_BASE = ['fence-lines', 'asides', 'admonitions-alone', 'pins', 'strip'];

	// The decoration examples annotate whatever text is there, so each installs only under its
	// own seed: leaking into the others, their decorations would disturb those suites.
	const seedPlugins: Record<string, PluginsProp> = {
		// Kept to its own seed so the `[^…]:` opener takes lines only in the footnotes
		// suite, leaving the other seeds to parse as they did.
		footnotes: [DEMO_FOOTNOTES],
		'footnotes-ref': [DEMO_FOOTNOTES],
		// Emoji takes `:smile:` in whatever editor lists it, so it is kept to its own seed and never
		// disturbs prose holding a shortcode in another suite.
		emoji: [DEMO_EMOJI],
		// The `![[…]]` handler creates a built-in `image`, so once installed it would take `!`
		// in every other seed's prose; kept to its own.
		'wiki-embed': [wikiEmbedPlugin],
		// The bare `#` trigger would take `#` in every other seed's prose once installed,
		// so it is kept to its own seed.
		tags: [tagsPlugin],
		// `[[` takes `[` ahead of the built-in link in every other seed's prose; kept to its own.
		wikilinks: [wikiLinksPlugin()],
		// `[[` again, read as a built-in link in its own syntax; kept to its own seed.
		'inline-link': [inlineLinkPlugin],
		// `{{` as a widget that takes a key of its own; kept to its own seed, as `chips` is.
		'inline-key': [inlineKeyPlugin],
		// `==` pairs as a mark wherever it's installed; kept to its own seed.
		'highlight-mark': [highlightPlugin],
		// `{>>` and `{<<` would take `{` in every other seed's prose; kept to its own.
		'comment-anchor': [anchorPlugin],
		// `<alt>` would take that tag in every other seed's prose; kept to its own.
		versions: [versionsPlugin],
		// `{{` would take `{` in every other seed's prose; kept to its own.
		chips: [chipsPlugin],
		// The same tags as mark decorations over plain text: no widget, no source to show.
		'tags-marks': [tagMarks],
		// Every inline-menu source at once: `#`, `[[`, `@` and `/` must not take each other's keys.
		'inline-menu': [tagMarks, docLinkMenuPlugin, heldCommitMenuPlugin, DEMO_SLASH_COMMANDS],
		// `%%parrot` is a narrower form of the base memo fixture's `%%`, and the bird animates on
		// an interval; kept to its own seed so neither reaches another suite.
		parrot: [DEMO_PARROT],
		hloccur: [DEMO_HIGHLIGHT_OCCURRENCES],
		// The multi-line block math with the highlight package listed, for a grammar that lands while the
		// source is selected. Kept to its own seed: the package's languages fill every code picker.
		'mathblock-highlight': [DEMO_HIGHLIGHT],
		// Every highlight.js grammar beside latex, for the picker's `math` row; kept to its own seed.
		'math-picker-all': [highlight({ renderer: highlightJs({ languages: allLanguages }) })],
		// The same plugin over a document with a table cell and a code block.
		'hloccur-memo': [DEMO_HIGHLIGHT_OCCURRENCES],
		ghost: [ghostTextPlugin],
		fold: [foldPlugin],
		'fold-table': [foldPlugin],
		badge: [blockBadgePlugin],
		// Blocks drawn by a block type's `draw`; their types open only in this seed.
		drawn: [drawnPlugin],
		// A container on fenced lines that folds; its type opens only in this seed.
		folds: [foldsPlugin],
		// A folding container whose drawing is a moment shorter on every update; its own seed.
		shrink: [shrinkPlugin],
		// Fenced blocks whose fence lines the editor draws; without the base plugins, whose math block
		// would take the ```math fence.
		'fence-lines': [fenceLinesPlugin],
		// A container whose type takes a key and offers a menu row of its own.
		alerts: [alertsPlugin],
		// One-line types whose keys run over a selection; without the base plugins, whose memo takes `%%`.
		pins: [pinsPlugin],
		// Two `:::` types a plugin value makes on `colonLines`; nothing else turns directives on here.
		asides: [asidesPlugin],
		// A `:::` type whose children sit side by side and all stay mounted, and the `/` menu that
		// inserts into it; its type opens only here.
		strip: [stripPlugin, DEMO_SLASH_COMMANDS],
		// The carousel package, a `:::note` beside it for scale; its type opens only here.
		carousel: [DEMO_CAROUSEL],
		// The admonitions alone, a pasted alert landing as a `:::` box.
		'admonitions-alone': [admonitions({ convertAlertsOnPaste: true })],
		// A table of contents on `depends`; its type opens only in this seed.
		outline: [outlinePlugin],
		// Footnote numbers as a paint on `paintDepends`; its references paint only in this seed.
		'note-numbers': [noteNumbersPlugin],
		// Footnote references as inline widgets on `depends`; they draw only in this seed.
		'note-refs': [noteRefsPlugin],
		// A chip that follows, with a tab stop and a button of its own; it draws only in this seed.
		'follow-keys': [followKeysPlugin],
		// A command that writes through `edit()`; the openers suite runs on this seed.
		math: [draftWriterPlugin],
		// `?seed=sim` puts long-lived decoration sources under the simulation's corruption
		// checks; the widget source keys on markers only the simulation's own document holds.
		sim: [simMarkPlugin, simIslandPlugin]
	};
</script>

<script lang="ts">
	import { type LinkClick, type PresentationMode } from '#lib';
	import { Editor } from '#lib/svelte.js';
	import type { KeybindingOverride } from '#lib/schema/keybinding-overrides.js';
	import type { PageData } from './$types';
	import { harnessPasteImageFor, installTestProbes } from '../editor/test-probes';
	import { HarnessSource } from '../editor/harness-source.svelte';
	import { trackParityDocument } from '../../parity-documents.svelte';
	import {
		convertGithubAlertsInDocument,
		hasGithubAlert
	} from '@voithos-labs/aragonite-admonitions';

	let { data }: { data: PageData } = $props();

	// The `> [!NOTE]` inside a fence is what the Convert button must leave alone: it stays literal.
	const ADMONITIONS_SEED = [
		'# Admonitions',
		'',
		':::important',
		'Untitled — the kind name stands in for the missing title.',
		':::',
		'',
		':::tip Pro tip',
		'A titled tip.',
		':::',
		'',
		':::caution Heads up',
		'A titled caution.',
		':::',
		'',
		'Migrate the blockquote alert below with the Convert button:',
		'',
		'> [!CAUTION]',
		'> Still a blockquote alert.',
		'',
		'```markdown',
		'> [!NOTE]',
		'> Inside a fence — must not convert.',
		'```',
		''
	].join('\n');

	// One diagram with invalid code (no diagram type, so mermaid rejects it every time)
	// and a plain ```js fence that must stay a code block.
	const MERMAID_SEED = [
		'# Mermaid',
		'',
		'```mermaid',
		'graph TD',
		'\tA[Start] --> B[Finish]',
		'```',
		'',
		'```mermaid',
		'sequenceDiagram',
		'\tAlice->>Bob: Hello',
		'```',
		'',
		'```mermaid',
		'notadiagram',
		'broken',
		'```',
		'',
		'```js',
		'const x = 1;',
		'```',
		'',
		'After',
		''
	].join('\n');

	// The seed comes from the load function, so server and client render the same document;
	// after that the probes own `source`.
	const SEEDS: Record<string, string> = {
		callout: ':::callout Title\nFirst\n:::\n',
		details: '<details open>\n<summary>Summary</summary>\n\nBody\n\n</details>\n',
		carousel:
			'Before\n\n:::carousel Hike, May\n\n![The ridge](/test-fixtures/photos/mountain-500x350.png)\n\n![](/test-fixtures/photos/square-300x300.png)\n\n![Cloud coming in](/test-fixtures/photos/shot-500x300.png)\n\n:::\n\n:::note Beside it\nA note for scale.\n:::\n\nAfter\n',
		admonitions: ADMONITIONS_SEED,
		'admonitions-alone': ADMONITIONS_SEED,
		math: 'Before $x^2$ after\n\nNext\n',
		// Two inline equations in one paragraph: a click elsewhere in the block collapses the
		// shown source, and a click on the second widget switches to it.
		'math-two': 'Sum $E=mc^2$ and $a^2+b^2=c^2$ tail\n\nNext\n',
		// A second visual line puts real text directly below the widget, so the hit test that
		// shows the source is exercised on both axes.
		'math-multiline': '$x^2$ first line padding\nsecond visual line here\n\nNext\n',
		// Paragraphs either side, so the block-math e2e can drive arrow nav in and out.
		mathblock: 'Before\n\n$$x^2$$\n\nAfter\n',
		// GitHub's third math form, the same block type as `$$`.
		mathfence: 'Before\n\n```math\nx^2\n```\n\nAfter\n',
		// A multi-line `aligned` fence: the render must survive the `\n`s inside it (A7), and
		// the shown source must stay one text node so the offset walk is exact.
		'mathblock-multiline':
			'Before\n\n$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$\n\nAfter\n',
		'mathblock-highlight':
			'Before\n\n$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$\n\nAfter\n',
		// Inline math inside a table cell: the cell's render reuses component widgets, so the
		// mount id stays the same while typing.
		mathtable: '| Formula | Note |\n| --- | --- |\n| $x^2$ | ok |\n\nAfter\n',
		mermaid: MERMAID_SEED,
		// A plain `%%` memo block between two paragraphs: the editable-leaf case.
		memo: 'Before\n\n%% memo text\n\nAfter\n',
		// A known block count, plus an Enter split at the root and an undo, for the check that
		// the plugin stays attached across a structural edit.
		docstats: 'First\n\nSecond\n',
		// Both heading syntaxes above a top-level `[[toc]]`, with a trailing paragraph to click
		// away to; the toc example reads its heading list off the `document` prop.
		toc: '# Overview\n\n## Details\n\nAppendix\n========\n\n[[toc]]\n\nFooter\n',
		// A `[[toc]]` nested inside a blockquote below the headings: the prop reaches a
		// nested block only through editor context, so this pins the container render path.
		'toc-nested': '# Chapter One\n\n## Section A\n\n> [[toc]]\n\nAfter\n',
		// 'cat' twice in block 0 and once in block 1; 'catalog' pins the whole-word scan.
		hloccur: 'the cat sat on a mat and a cat ran\n\na cat sleeps\n\nthe catalog is here.\n',
		// 'alpha' twice in the paragraph, once in a table body cell (highlights), once inside
		// a fenced code block (skipped, a non-prose leaf).
		'hloccur-memo':
			'alpha beta alpha\n\n| head | note |\n| --- | --- |\n| alpha | ok |\n\n```\nalpha in code\n```\n',
		// Two plain paragraphs: the ghost widget follows focus between them, and an Enter split
		// gives the empty-paragraph case for the caret anchor.
		ghost: 'Hello world\n\nSecond paragraph\n',
		// One `[>…<]` fold range mid-paragraph; the trailing paragraph is there to click away to.
		fold: 'abc [>HIDDEN SECRET<] def\n\nplain text\n',
		// A fold range inside a table cell: the case for a widget inside a cell.
		'fold-table': '| a [>SECRET<] b | c |\n| --- | --- |\n| d | e |\n',
		// Two headings among paragraphs for the badge predicate's positive and negative.
		badge: '# Title\n\nfirst para\n\n## Sub\n\nsecond para\n',
		// A field box between two lines to walk in from and out to, a fence drawn as a preview, and
		// a container drawn as a box.
		alerts: 'intro\n\n%> [!NOTE]\n%> inside\n\nafter\n',
		pins: '@@ one\n\nbeta\n\n@@ two\n\ngamma\n',
		// A code block and a `%%%` block between paragraphs, then a `%%plain` block with no `draw`.
		'fence-lines':
			'before\n\n```js\nfirst line\nsecond line\n```\n\nbetween\n\n%%%\nfirst line\nsecond line\n%%%\n\nafter\n\n%%plain\nplain body\n%%\n',
		drawn:
			'above the field, a line\n\n```field\nfirst line here\nsecond line here\n```\n\nbelow the field, a line\n\n```shown\nhello\n```\n\n%> aside text\n',
		// A titled `:::aside` and an untitled one between paragraphs.
		asides: 'before\n\n:::aside T\nbody\n:::\n\nbetween\n\n:::aside\nbody\n:::\n\nafter\n',
		strip: 'before\n\n:::strip T\n\none\n\ntwo\n\n:::\n\nafter\n',
		// A paragraph above a fold, open, and a paragraph below.
		folds: 'above\n\n[fold open]\ntitle: T\n\nbody\n\n[/fold]\n\nbelow\n',
		// Three headings under an outline, the last far enough down that the outline leaves the
		// window when the editor scrolls to its end.
		outline:
			[
				'[[outline]]',
				'# Alpha',
				'para one',
				'## Beta',
				'para two',
				...Array.from({ length: 200 }, (_, i) => `filler ${i}`),
				'## Omega'
			].join('\n\n') + '\n',
		// References to number: `b` first, then `a`, then `b` again; the last paragraph says none.
		'note-numbers': 'A first[^b] reference.\n\nA second[^a] and[^b] again.\n\nPlain paragraph.\n',
		// The same references, drawn as widgets, then a tag that follows a click.
		'note-refs':
			'A first[^b] reference.\n\nA second[^a] and[^b] again.\n\nPlain paragraph.\n\nFiled under #work today.\n',
		// A footnote definition whose body is one editable paragraph: the container's editing,
		// Backspace and undo case.
		footnotes: 'A note reference [^a] in prose.\n\n[^a]: The note body.\n',
		// Typing an earlier reference into block 0 renumbers block 1's widgets although block 1
		// is never edited, which a widget reused by key would miss.
		'footnotes-ref':
			'Intro line here.\n\nBody has [^a] and [^b] here.\n\n[^a]: First note.\n\n[^b]: Second note.\n',
		// A `:smile:` mid-prose (block 0) plus a plain typing target (block 1).
		emoji: 'Mood :smile: today\n\nType here\n',
		// The handler creates a built-in image; the explicit size makes one resize step visible
		// in the bytes, with prose either side to click away to and to put the caret in.
		'wiki-embed': 'Before\n\n![[/test-fixtures/sample.png|400]]\n\nAfter\n',
		// A link in its own syntax mid-prose (block 0) and a block to click away to.
		'inline-link': 'See [[note|Shown]] here\n\nAfter\n',
		// The widget under a block of its own, so its document bytes aren't its block's.
		'inline-key': 'Before\n\nan {{chip}} here\n',
		// A chip mid-prose and a block to click away to.
		'follow-keys': 'Go to @home now\n\nAfter\n',
		// A highlight mid-prose (block 0), plain words to toggle one on (block 1).
		'highlight-mark': 'A ==bright== word\n\nplain words here\n\n| a |\n| - |\n| cell words |\n',
		// Anchors in one block (0), across two (1 and 2), around a bold (3), at a line's start and
		// end (4), around nothing (5), and a side with no partner (6).
		'comment-anchor':
			'A {>>a}noted{<<a} word\n\nAcross {>>b}two\n\nblocks{<<b} end\n\nSome {>>c}**bold**{<<c} text\n\n{>>d}whole line{<<d}\n\nAn {>>e}{<<e} empty pair\n\nA lone {<<x} side\n',
		// One mid-sentence (0), one starting a line (1), one ending it (2), a line that is all one (3),
		// empty ones mid-sentence and alone in each kind of line (4 to 8), and plain lines between.
		versions:
			'The <alt>big</alt><!--2 / quiet / silent --> dog.\n\n<alt>First</alt><!--1 / two --> words.\n\nIt <alt>ended.</alt><!--1 / two -->\n\n<alt>Whole.</alt><!--1 / two -->\n\nAn <alt></alt><!--1 / two --> empty one\n\n<alt></alt><!--1 / two -->\n\n# <alt></alt><!--1 / two -->\n\n- <alt></alt><!--1 / two -->\n\n> <alt></alt><!--1 / two -->\n\nUse <alt> in prose\n',
		// The caption is the bytes after the marker, so block 0 is the caption to edit and
		// block 1 is there to click away to.
		parrot: '%%parrot party responsibly\n\nAfter\n',
		// A tag mid-prose, one opening a line (the case a bare `#` heading opener contests),
		// one inside a heading's own content, and a plain typing target.
		tags: 'Filed under #project and #work/admin today\n\n#inbox leads this line\n\n# Heading with #tag inside\n\nType here\n',
		// A link mid-prose, a typing target, a Markdown link, a link and a bare URL in a table cell,
		// a bare URL and an angle autolink (requirements/plugins/wikilinks.md has what each is for).
		wikilinks:
			'See [[Meeting notes]] for today\n\nType here\n\nRead [the docs](https://example.com/) first\n\n| Note |\n| - |\n| [[Cell note]] here https://example.org/cell |\n\nhttps://example.org/bare\n\nSee <https://example.org/angle> here\n',
		// A chip in a paragraph and one inside a table cell, the two blocks a selected widget lives in.
		chips: 'Prose {{alpha}} here\n\n| Note | B |\n| --- | --- |\n| x {{beta}} y | z |\n\nAfter\n',
		'tags-marks':
			'Filed under #project and #work/admin today\n\n#inbox leads this line\n\n# Heading with #tag inside\n\nType here\n',
		// `project` appears twice so it ranks first; the code span and the link destination are
		// places where `#` is not a tag.
		'inline-menu':
			'Filed under #project and #work/admin and #project\n\n#inbox leads\n\nType here\n\n- item\n\nIn `code` span\n\nSee [the docs](https://example.com/) here\n'
	};
	// svelte-ignore state_referenced_locally
	const plugins = [
		...(SEEDS_WITHOUT_BASE.includes(data.seed ?? '') ? [] : basePlugins),
		...(seedPlugins[data.seed ?? ''] ?? [])
	];
	// svelte-ignore state_referenced_locally
	const source = new HarnessSource(SEEDS[data.seed ?? ''] ?? SEEDS.callout);
	let keybindings = $state<KeybindingOverride[] | undefined>(undefined);
	let presentationMode = $state<PresentationMode>('source');
	// The seeds whose suites switch mode or theme for real through the header controls. Kept
	// per seed, so no other suite's DOM gains extra buttons.
	const MODE_TOGGLE_SEEDS = ['mathblock', 'details'];
	const THEME_TOGGLE_SEEDS = ['mermaid', 'fence-lines', 'shrink', 'carousel'];
	// Its controls stay on screen while the page box scrolls to the document's end.
	const PINNED_CONTROLS_SEEDS = ['shrink'];
	// The seeds whose links follow on a plain click, as a host that opts in, with a toggle to
	// switch the gesture back after mount.
	const PLAIN_LINK_CLICK_SEEDS = ['wikilinks', 'follow-keys'];
	// svelte-ignore state_referenced_locally
	let linkClick = $state<LinkClick>(
		PLAIN_LINK_CLICK_SEEDS.includes(data.seed ?? '') ? 'plain' : 'modifier'
	);
	let theme = $state<'dark' | 'light'>('dark');
	let editor = $state<ReturnType<typeof Editor>>();
	// svelte-ignore state_referenced_locally
	const onPasteImage = harnessPasteImageFor(data.imagePaste);

	trackParityDocument(() => editor);

	$effect(() => {
		if (!editor) return;
		installTestProbes({
			editor,
			source,
			plugins,
			setKeybindings: (overrides) => {
				keybindings = overrides;
			},
			setPresentationMode: (mode) => {
				presentationMode = mode;
			}
		});
	});

	// The document-rewrite pattern the guides recommend: rewrite the Markdown and write it back
	// through the `source` prop. One whole-document swap, so undo history and caret do not survive.
	function convertAlerts() {
		if (!editor) return;
		const { converted, changed } = convertGithubAlertsInDocument(editor.doc.text);
		if (changed) source.load(converted);
	}

	// A marker inside a code fence must not light the button, so the cheap text check runs
	// first and a parse confirms it.
	function canConvertSource(s: string): boolean {
		return hasGithubAlert(s) && convertGithubAlertsInDocument(s).changed;
	}
	// Not a $derived: canConvertSource parses, and a parse during render would run before the
	// asynchronous plugin installs and report every opener as a late registration.
	// eslint-disable-next-line svelte/prefer-writable-derived -- the delay is required (see above)
	let canConvert = $state(false);
	$effect(() => {
		canConvert = canConvertSource(source.text);
	});
	$effect(() => {
		// Only the seed that shows the Convert button reads the document again on every edit.
		if (!editor || data.seed !== 'admonitions') return;
		return editor.on('edit', () => {
			canConvert = canConvertSource(editor!.doc.text);
		});
	});
</script>

<div class="plugins-harness aragonite-editor-theme" data-scroll-mode={data.scrollMode}>
	{#if data.seed === 'admonitions'}
		<div class="harness-controls">
			<button onclick={convertAlerts} disabled={!canConvert} data-testid="convert-alerts">
				Convert GitHub alerts
			</button>
		</div>
	{/if}
	{#if data.seed === 'inline-menu'}
		<div class="harness-controls">
			<!-- preventDefault keeps the document's caret: `open` writes the trigger where it stands. -->
			<button
				data-testid="open-tag-menu"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => editor?.openMenu(tagMenu)}
			>
				Insert tag
			</button>
			<button
				data-testid="open-doc-link-menu"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => editor?.openMenu(docLinkMenu)}
			>
				Link document
			</button>
		</div>
	{/if}
	{#if MODE_TOGGLE_SEEDS.includes(data.seed ?? '')}
		<div class="harness-controls">
			<!-- preventDefault keeps focus in the editor: a mode switch while a block is showing
			     its source must commit through the mode effect, not through a blur. -->
			<button
				data-testid="presentation-toggle"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => (presentationMode = presentationMode === 'reading' ? 'source' : 'reading')}
			>
				{presentationMode === 'reading' ? 'Source mode' : 'Reading mode'}
			</button>
		</div>
	{/if}
	{#if PLAIN_LINK_CLICK_SEEDS.includes(data.seed ?? '')}
		<div class="harness-controls">
			<button
				data-testid="link-click-toggle"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => (linkClick = linkClick === 'plain' ? 'modifier' : 'plain')}
			>
				{linkClick === 'plain' ? 'Ctrl-click links' : 'Plain-click links'}
			</button>
		</div>
	{/if}
	{#if THEME_TOGGLE_SEEDS.includes(data.seed ?? '')}
		<div class="harness-controls" class:pinned={PINNED_CONTROLS_SEEDS.includes(data.seed ?? '')}>
			<button
				data-testid="theme-toggle"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => (theme = theme === 'dark' ? 'light' : 'dark')}
			>
				{theme === 'dark' ? 'Light theme' : 'Dark theme'}
			</button>
		</div>
	{/if}
	<Editor
		bind:this={editor}
		source={source.text}
		{keybindings}
		{plugins}
		{presentationMode}
		{theme}
		{linkClick}
		scrollMode={data.scrollMode}
		{onPasteImage}
		blockDragHandles
	/>
</div>

<style>
	.plugins-harness {
		width: 100vw;
		height: 100vh;
		display: flex;
		flex-direction: column;
	}

	.plugins-harness[data-scroll-mode='host'] {
		overflow-y: auto;
	}

	.harness-controls {
		display: flex;
		gap: 0.5rem;
		padding: 0.4rem;
	}

	.harness-controls.pinned {
		position: sticky;
		top: 0;
		z-index: 1;
		background: Canvas;
	}

	.plugins-harness :global(.decoration-overlay.hl-occurrence) {
		background: rgba(250, 204, 21, 0.35);
	}

	.plugins-harness :global(.decoration-overlay.sim-standing-mark) {
		background: rgba(96, 165, 250, 0.3);
	}

	/* Generated content only: the widgets add no text, so the raw-offset walk reads the
	   block back exactly. */
	.plugins-harness :global(.decoration-island.sim-replace-island)::after {
		content: '…';
		color: #9ca3af;
	}

	.plugins-harness :global(.decoration-island .sim-widget-island-content) {
		display: inline-block;
		width: 2px;
		background: rgba(52, 211, 153, 0.6);
	}

	.plugins-harness :global(.decoration-badge .sim-badge) {
		display: inline-block;
		margin-right: 0.3rem;
		padding: 0 0.25rem;
		border-radius: 3px;
		background: rgba(251, 191, 36, 0.35);
		font-size: 0.7em;
	}
</style>
