<script module lang="ts">
	import { highlight } from '@voithos-labs/aragonite-highlight';
	import { highlightJs } from '@voithos-labs/aragonite-highlight/renderer';
	import { allLanguages } from '@voithos-labs/aragonite-highlight/languages';

	// The harness highlights code as a host listing the package does. `?languages=all` opts into
	// every grammar; `?extraLanguage=on` hands the engine one of the host's own, loaded on first use.
	const highlightPlugin = highlight({ renderer: highlightJs() });
	const allLanguagesPlugin = highlight({ renderer: highlightJs({ languages: allLanguages }) });
	const extraLanguagePlugin = highlight({
		renderer: highlightJs({
			languages: {
				elixir: {
					load: () => import('highlight.js/lib/languages/elixir'),
					aliases: ['ex', 'exs']
				}
			}
		})
	});
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { type PresentationMode } from '#lib';
	import { Editor, type EditorProps } from '#lib/svelte.js';
	import { HARNESS_SHOWCASE_CONTENT } from '#lib/e2e/test-content.js';
	import type { KeybindingOverride } from '#lib/schema/keybinding-overrides.js';
	import DebugPanel from '../../debug-panel/DebugPanel.svelte';
	import { createPanelState } from '../../debug-panel/panel-state.svelte';
	import { createDebugPanelFeed } from '../../debug-panel/panel-feed.svelte';
	import InsertToolbar from '../../InsertToolbar.svelte';
	import { harnessPasteImageFor, installTestProbes, throwProbePlugin } from './test-probes';
	import { HarnessSource } from './harness-source.svelte';
	import { trackParityDocument } from '../../parity-documents.svelte';
	import { slashCommands } from '@voithos-labs/aragonite-slash-commands';
	import { localStorageWords, spellcheck } from '@voithos-labs/aragonite-spellcheck';
	import { countActionPlugin } from './count-action-plugin';
	import { paintProbePlugin } from './paint-probe-plugin';
	import { DRAG_LOG_DOCUMENT, installDragLog, logImport } from './drag-log';

	// Harness flags all arrive as URL params; SSR has no location, so the guard lives here once.
	const param = (name: string): string | null =>
		typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get(name);

	// `?dragLog=<url>` sends each drag event on the editor to a collector there (`drag-log.ts`).
	const dragLogUrl = param('dragLog');
	const source = new HarnessSource(dragLogUrl ? DRAG_LOG_DOCUMENT : HARNESS_SHOWCASE_CONTENT);
	let keybindings = $state<KeybindingOverride[] | undefined>(undefined);
	// $state so the {#key} remount on toggle re-points the test probes and debug
	// panel at the new editor instance (bind:this reassigns it).
	let editor = $state<ReturnType<typeof Editor>>();

	// On by default here, unlike the library, so the handle specs need no param. Fixed at mount,
	// so the header checkbox remounts through {#key}, passing the content across.
	let dragHandlesOn = $state(param('dragHandles') !== 'false');

	function toggleDragHandles() {
		if (editor) source.load(editor.doc.text);
		dragHandlesOn = !dragHandlesOn;
	}

	const onPasteImage =
		dragLogUrl && param('imagePaste') === 'on'
			? logImport(dragLogUrl)
			: harnessPasteImageFor(param('imagePaste'));
	// `?imageCrossOrigin=anonymous` draws every image in that CORS mode, so a picture served
	// cross-origin with CORS headers can be read and copied.
	const imageCrossOrigin =
		param('imageCrossOrigin') === 'anonymous' ? () => 'anonymous' as const : undefined;

	// Off by default because anything above the blocks shifts what the geometry specs measure. The
	// header's toggle sits outside the scroll container, so clicking it cannot scroll the page.
	const headerOn = param('header') === 'on';
	let headerTall = $state(false);

	// Off by default: `/` would open a menu in every spec that types one after a space. Created
	// here because the showcase's plugin module would load KaTeX's stylesheet into this page.
	const slashPlugins = param('slash') === 'on' ? [slashCommands] : [];
	// `?actions=on` lists one selection action, for the toolbar's and the right-click menu's rows.
	const actionPlugins = param('actions') === 'on' ? [countActionPlugin] : [];
	// `?spell=on` keeps added words in localStorage, `?spell=bare` keeps none: Add to dictionary
	// and Remove from dictionary show only with the first.
	const spell = param('spell');
	const spellPlugins =
		spell === 'on'
			? [spellcheck(localStorageWords('aragonite-harness:spelling'))]
			: spell === 'bare'
				? [spellcheck]
				: [];
	// `?paint=on` lists a plugin whose `paint` a spec sets through `__test.paint`.
	const paintPlugins = param('paint') === 'on' ? [paintProbePlugin] : [];
	// The throw probe is listed so `__test.makeBlockThrowOnRender` resolves its block in this editor.
	const pagePlugins = [
		param('extraLanguage') === 'on'
			? extraLanguagePlugin
			: param('languages') === 'all'
				? allLanguagesPlugin
				: highlightPlugin,
		throwProbePlugin,
		...slashPlugins,
		...actionPlugins,
		...spellPlugins,
		...paintPlugins
	];

	// Stand-in host hooks, so the code block gutter's run and overflow buttons render. Off by
	// default, since the block specs measure that gutter's width.
	const codeActionsOn = param('codeActions') === 'on';
	// Recorded on the body dataset rather than rendered: a visible readout would shift the
	// block geometry the rest of the suite measures, and this only has to prove the hook fired.
	const onRunCode = codeActionsOn
		? (req: { code: string; info: string }) => {
				document.body.dataset.lastCodeRun = `${req.info || 'text'}: ${req.code.trim().slice(0, 40)}`;
			}
		: undefined;
	const codeMenuItems = codeActionsOn
		? () => [
				{ id: 'stub-run-above', label: 'Run all above', run: () => {} },
				{ id: 'stub-clear', label: 'Clear output', run: () => {}, disabled: true }
			]
		: undefined;

	// `?paddedList=on` reproduces the documented host layout that pads the block list itself, so
	// the visible side gutter reports the list as the click target rather than the editor root.
	const paddedListOn = param('paddedList') === 'on';

	// `?insertToolbar=on` mounts the shared insert strip above the editor. Off by default: a
	// standing bar shifts the block geometry the rest of the suite measures.
	const insertToolbarOn = param('insertToolbar') === 'on';

	// `?selectionToolbar=off` passes the prop false, which leaves a finger's range its clipboard row.
	const selectionToolbarOn = param('selectionToolbar') !== 'off';

	// `?searchAnchor=on` mounts a fixed pane outside `.aragonite-editor-theme` for the find and
	// replace bar to sit in. Off by default: it would cover geometry the rest of the suite measures.
	const searchAnchorOn = param('searchAnchor') === 'on';
	let searchAnchorEl = $state<HTMLElement>();
	let anchorAttached = $state(true);
	// `?theme=light` starts in the light tokens; the header toggle still flips it live.
	let editorTheme = $state(param('theme') === 'light' ? 'light' : 'dark');

	// `?presentationMode=…` starts in that mode; the prop reads live, so the header
	// toggles need no remount (unlike blockDragHandles).
	const PARAM_MODES: PresentationMode[] = ['reading', 'preview-block', 'preview-inline', 'live'];
	let presentationMode = $state<PresentationMode>(
		PARAM_MODES.find((m) => m === param('presentationMode')) ?? 'source'
	);

	// `?placeholder=…` starts with that string; the prop reads live, so a spec sets the function
	// form through `__test.setPlaceholder` with no remount.
	let placeholder = $state<EditorProps['placeholder']>(param('placeholder') ?? undefined);

	// `?caret=native|drawn` starts with that prop; the prop reads live, like the mode.
	const CARET_MODES = ['auto', 'native', 'drawn'] as const;
	let caret = $state<NonNullable<EditorProps['caret']>>(
		CARET_MODES.find((m) => m === param('caret')) ?? 'auto'
	);

	// The testids are pinned by the presentation e2e.
	const PRESENTATION_TOGGLES: { mode: PresentationMode; testid: string; label: string }[] = [
		{ mode: 'reading', testid: 'presentation-toggle', label: 'Reading mode' },
		{ mode: 'preview-block', testid: 'preview-block-toggle', label: 'Block preview' },
		{ mode: 'preview-inline', testid: 'preview-inline-toggle', label: 'Inline preview' },
		{ mode: 'live', testid: 'live-toggle', label: 'Live mode' }
	];

	// Records into an array on the page instead of opening a window. Set only in reading mode:
	// onLinkActivate replaces the default open-in-a-tab, which source mode's specs check.
	function recordLinkActivation(url: string) {
		((window as unknown as { __linkActivations?: string[] }).__linkActivations ??= []).push(url);
	}

	const panel = createPanelState();
	const panelFeed = createDebugPanelFeed(() => editor);

	trackParityDocument(() => editor);

	$effect(() => {
		if (!editor || !dragLogUrl) return;
		const logged = editor;
		// Untracked: the log reads the document, and a rerun on each edit would drop its listeners.
		return untrack(() =>
			installDragLog({
				url: dragLogUrl,
				root: () => document.querySelector('.editor'),
				text: () => logged.doc.text,
				onEdit: (heard) => logged.on('edit', heard)
			})
		);
	});

	$effect(() => {
		if (!editor) return;
		installTestProbes({
			editor,
			source,
			setKeybindings: (overrides) => {
				keybindings = overrides;
			},
			setPresentationMode: (mode) => {
				presentationMode = mode;
			},
			setPlaceholder: (value) => {
				placeholder = value;
			},
			setCaret: (mode) => {
				caret = mode;
			}
		});
	});
</script>

<!-- The host's own content, mounted in the header slot; its link follows the page's
     link behaviour, not the editor's modifier-click rule. -->
{#snippet documentHero()}
	<div class="demo-hero" data-testid="harness-header" style:height={headerTall ? '240px' : '80px'}>
		<input
			class="demo-hero-title"
			data-testid="hero-title"
			aria-label="Document title"
			value="Untitled document"
		/>
		<!-- A contenteditable title is the likelier shape for a header like this, and the one
		     that puts a browser caret inside the editor root. -->
		<div
			class="demo-hero-note"
			data-testid="hero-note"
			contenteditable="true"
			role="textbox"
			aria-label="Document note"
			tabindex="0"
		>
			A note in the host's chrome
		</div>
		<a href="#hero-link" data-testid="hero-link">#tag</a>
	</div>
{/snippet}

<!-- The light host-chrome tokens apply only where the attribute sits on the same element as
     the class, so this wrapper has both. -->
<div class="test-harness aragonite-editor-theme" data-editor-theme={editorTheme}>
	<header class="demo-header">
		<div class="demo-heading">
			<h1 class="demo-title">aragonite</h1>
			<p class="demo-note">
				Live demo of the CST block editor. The debug panel on the right inspects the syntax tree,
				selection, undo stack, and operations log as you type.
			</p>
		</div>
		<label class="demo-toggle">
			<input type="checkbox" checked={dragHandlesOn} onchange={toggleDragHandles} />
			Drag handles
		</label>
		{#if headerOn}
			<button
				type="button"
				class="demo-btn"
				data-testid="header-height-toggle"
				onclick={() => (headerTall = !headerTall)}
			>
				Header: {headerTall ? 'tall' : 'short'}
			</button>
			<!-- The same field mounted outside the editor root: what says whether a key
			     combination's result is about the header slot or about text fields in general. -->
			<input
				class="demo-btn"
				data-testid="outside-title"
				aria-label="Outside title"
				value="Outside the editor"
			/>
		{/if}
		<button
			type="button"
			class="demo-btn"
			data-testid="header-theme-toggle"
			onclick={() => (editorTheme = editorTheme === 'dark' ? 'light' : 'dark')}
		>
			{editorTheme === 'dark' ? 'Soft dark' : 'Soft light'}
		</button>
		{#each PRESENTATION_TOGGLES as toggle (toggle.mode)}
			<label class="demo-toggle">
				<input
					type="checkbox"
					data-testid={toggle.testid}
					checked={presentationMode === toggle.mode}
					onchange={() =>
						(presentationMode = presentationMode === toggle.mode ? 'source' : toggle.mode)}
				/>
				{toggle.label}
			</label>
		{/each}
	</header>
	<div class="demo-body">
		{#if insertToolbarOn}
			<InsertToolbar {editor} />
		{/if}
		<div class="editor-slot" class:padded-list={paddedListOn}>
			{#key dragHandlesOn}
				<Editor
					bind:this={editor}
					source={source.text}
					blockDragHandles={dragHandlesOn}
					selectionToolbar={selectionToolbarOn}
					{keybindings}
					{presentationMode}
					{placeholder}
					{caret}
					{onRunCode}
					{codeMenuItems}
					onLinkActivate={presentationMode === 'reading' ? recordLinkActivation : undefined}
					{onPasteImage}
					{imageCrossOrigin}
					header={headerOn ? documentHero : undefined}
					theme={editorTheme}
					searchBarAnchor={anchorAttached ? searchAnchorEl : null}
					plugins={pagePlugins}
				/>
			{/key}
		</div>
		<DebugPanel {panel} {...panelFeed} />
	</div>
</div>

{#if searchAnchorOn}
	<!-- Deliberately outside `.aragonite-editor-theme`: a themed ancestor here would resolve the
	     bar's tokens for it, hiding a bar that forgot to bring its own theme scope. -->
	<div class="anchor-pane" data-testid="search-anchor" bind:this={searchAnchorEl}></div>
	<div class="anchor-controls">
		<button
			type="button"
			data-testid="anchor-toggle"
			onclick={() => (anchorAttached = !anchorAttached)}
		>
			Anchor: {anchorAttached ? 'on' : 'off'}
		</button>
		<button
			type="button"
			data-testid="theme-toggle"
			onclick={() => (editorTheme = editorTheme === 'dark' ? 'light' : 'dark')}
		>
			Theme: {editorTheme}
		</button>
	</div>
{/if}

<style>
	/* Positioned, so the bar's own absolute placement resolves against this pane: the
	   consumer's side of the rule that the anchor is the box. */
	.anchor-pane {
		position: fixed;
		top: 8px;
		right: 8px;
		width: 420px;
		height: 44px;
	}
	.anchor-controls {
		position: fixed;
		bottom: 8px;
		right: 8px;
		display: flex;
		gap: 6px;
	}
	/* Dressed as the host app the editor ships into: a proportional `--font-editor` with code
	   kept monospace through `--font-code`, the example of the two typefaces pulling apart. */
	.test-harness {
		width: 100vw;
		height: 100vh;
		display: flex;
		flex-direction: column;
		--font-ui: Inter, system-ui, sans-serif;
		--font-editor: Inter, system-ui, sans-serif;
		--font-code: 'JetBrains Mono', ui-monospace, monospace;
		--color-bg: #2c2c2a;
		background: var(--color-bg);
		color: var(--color-text-primary, #ffffff);
		font-family: var(--font-ui);
	}

	.test-harness[data-editor-theme='light'] {
		--color-bg: #dfddd7;
	}
	.demo-header {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.75rem 1rem;
		border-bottom: 1px solid var(--color-border, #3e3e3b);
	}
	.demo-heading {
		min-width: 0;
	}
	.demo-toggle {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 13px;
		font-family: var(--font-ui, system-ui, sans-serif);
		color: var(--color-text-secondary, #cfcfca);
		accent-color: var(--color-accent, #567b67);
		cursor: pointer;
		user-select: none;
		white-space: nowrap;
	}
	.demo-toggle input {
		cursor: pointer;
		margin: 0;
	}
	/* The host app's button: transparent, bordered, and warming to primary on hover. */
	.demo-btn {
		flex: 0 0 auto;
		padding: 7px 14px;
		border: 1px solid var(--color-border, #3e3e3b);
		border-radius: 8px;
		background: transparent;
		color: var(--color-text-secondary, #cfcfca);
		font-family: var(--font-ui, system-ui, sans-serif);
		font-size: 13px;
		cursor: pointer;
		white-space: nowrap;
	}

	.demo-btn:hover {
		color: var(--color-text-primary, #e8e8e5);
	}
	.demo-hero {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.35rem;
		overflow: hidden;
		box-sizing: border-box;
		padding: 0.5rem 0;
		border-bottom: 1px solid var(--color-border, #3e3e3b);
	}
	.demo-hero-title {
		font-size: 1.6rem;
		font-weight: 600;
	}
	.demo-title {
		margin: 0;
		font-size: 1.1rem;
		font-weight: 600;
		font-family: var(--font-ui, system-ui, sans-serif);
	}
	.demo-note {
		margin: 0.25rem 0 0;
		font-size: 13px;
		color: var(--color-ui-dulled, #a3a39d);
	}
	.demo-body {
		flex: 1;
		display: flex;
		min-height: 0;
	}
	.editor-slot {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	/* Puts the visible side gutter on the block list rather than the root: the host layout a
	   gesture in the empty margin has to work through. */
	.padded-list :global(.editor > .block-list) {
		width: 100%;
		padding: 0 24px;
	}
</style>
