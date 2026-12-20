<script lang="ts">
	import { neverACommand } from '../../../browser/composition';
	import { onDestroy } from 'svelte';
	import { rendered } from '../../../rendered';
	import {
		CODE_COPY_LABEL,
		CODE_COPIED_LABEL,
		CODE_LANGUAGE_FIELD,
		CODE_MENU_LABEL,
		CODE_RAIL_LABEL,
		CODE_RUN_LABEL,
		codeLanguageLabel
	} from '../../../a11y-strings';
	import type { CodeMenuItem } from '../../../host-hooks';
	import type { MenuCloseCause, MenuPresence } from '../../menu/menu-presence.svelte';
	import type { Draft, DraftSpec } from '../../../schema/drafts';
	import type { PluginActivation } from '../../../schema/plugin-activation';
	import { languageOwner, pickerAliases, pickerLanguages } from './code-languages';
	import { fenceLanguage } from '../../../core/parsers/fence-syntax';
	import MenuIcon from '../../menu/MenuIcon.svelte';

	// What the modes that draw no fence show instead: the language control plus whatever
	// actions the host has enabled by installing a hook. A draft lives here and only a
	// commit reaches the tree.
	let {
		info,
		activation,
		editable,
		autoOpen = false,
		onCommit,
		onCancel,
		onRun,
		onCopy,
		menuItems,
		menuPresence,
		openDraft
	}: {
		/** The opener's full info string; the button shows its first token. */
		info: string;
		/** The editor's plugins, so the picker offers only the languages this editor highlights. */
		activation: PluginActivation;
		/** False in reading mode, which writes no bytes, so the chip is then a label. */
		editable: boolean;
		/** Open the language field as soon as the gutter mounts, for a fence the user just
		 *  created and has not given a language yet. */
		autoOpen?: boolean;
		/** Only Enter or a list pick calls this, and it owns the caret's landing afterwards. */
		onCommit: (info: string) => void;
		/** Nothing written. Escape and a second press on the chip ask for the caret back; a blur
		 *  must not yank it from wherever the user just clicked, so it does not. */
		onCancel: (returnCaret: boolean) => void;
		/** Absent when the host installed no execution hook, so no run button renders. */
		onRun?: () => void;
		/** Copies the fence body; resolves once the clipboard write settles. */
		onCopy: () => Promise<boolean>;
		/** Consulted on each open, so items read live state. Empty renders no affordance. */
		menuItems?: () => readonly CodeMenuItem[];
		menuPresence: MenuPresence;
		/** The open field is a draft of the block, dropped by a swap or a write to the block. */
		openDraft: (spec: DraftSpec) => Draft;
	} = $props();

	const language = $derived(fenceLanguage(info) || 'text');

	/** At most one popout is open: the language list or the overflow menu. Read as the state itself,
	 *  never a derived, since the draft and menu registries and a blur reach here after unmount. */
	let popout = $state<'closed' | 'languages' | 'menu'>('closed');
	let draft = $state('');
	let fieldDraft: Draft | null = null;
	onDestroy(() => fieldDraft?.end());
	// Filtering waits for a keystroke: the field opens empty, and until then the whole list
	// shows with the block's own language leading it, which is what a bare Enter re-commits.
	let filtering = $state(false);
	let activeIndex = $state(0);
	/** The user moved the highlight, so the row it sits on wins over whatever they typed. */
	let highlightMoved = $state(false);
	let copied = $state(false);
	let openMenuItems = $state<readonly CodeMenuItem[]>([]);

	let railEl: HTMLElement | undefined = $state();
	let chipEl: HTMLElement | undefined = $state();
	let inputEl: HTMLInputElement | undefined = $state();
	let listEl: HTMLElement | undefined = $state();
	let pickerEl: HTMLElement | undefined = $state();
	let menuEl: HTMLElement | undefined = $state();
	let menuButtonEl: HTMLElement | undefined = $state();

	// The picker offers what the renderer can highlight. `text` is always offered: it is how a
	// user clears a language, and no highlighter answers to that name.
	const listing = $derived.by(() => {
		const all = ['text', ...pickerLanguages(activation).filter((name) => name !== 'text')];
		const needle = filtering ? draft.trim().toLowerCase() : '';
		if (needle.length > 0) {
			// An alternate spelling is a search key, never a row of its own: `rs` finds `rust`,
			// and the list still carries one entry per language.
			const spellings = (name: string) => [name, ...pickerAliases(name, activation)];
			// A spelling typed whole leads, then the rows it starts, then the rows that merely
			// contain it, which are never marked until the user moves the highlight.
			const exact = all.filter((name) => spellings(name).includes(needle));
			const starts = all.filter(
				(name) => !exact.includes(name) && spellings(name).some((s) => s.startsWith(needle))
			);
			const seated = new Set([...exact, ...starts]);
			const contains = all.filter(
				(name) => !seated.has(name) && spellings(name).some((s) => s.includes(needle))
			);
			return { rows: [...exact, ...starts, ...contains], marksTop: seated.size > 0 };
		}
		// Unfiltered, the block's own language leads, spelled as the fence spells it, so the
		// row that matters is where the eye already is and its canonical form is not below it.
		const current = language;
		const rest = all.filter((name) => name !== current && !isCurrentLanguage(name));
		return { rows: [current, ...rest], marksTop: true };
	});
	const suggestions = $derived(listing.rows);
	/** Enter takes the marked row; with none marked, it writes the text as typed. */
	const rowMarked = $derived(highlightMoved || listing.marksTop);

	/** One language in two spellings is still the block's own, so the check compares the
	 *  language each spelling names rather than the text. */
	function isCurrentLanguage(name: string): boolean {
		const canonical = (spelling: string) =>
			languageOwner(spelling, activation)?.name ?? spelling.toLowerCase();
		return canonical(name) === canonical(language);
	}

	// The highlight cannot outrun a filter that shortened the list under it.
	$effect(() => {
		if (activeIndex >= suggestions.length) activeIndex = 0;
	});

	// Opens on mount for a fence that was just created. Checked against `editable` like every
	// other write, and fired once: setting it again would reopen the field after every commit.
	let autoOpened = false;
	$effect(() => {
		if (!autoOpen || autoOpened || !editable) return;
		autoOpened = true;
		open();
	});

	export function open(): void {
		if (!editable) return;
		draft = '';
		filtering = false;
		highlightMoved = false;
		popout = 'languages';
		fieldDraft?.end();
		// The field never saves on its own, so a close for either cause just closes it.
		fieldDraft = openDraft({ close });
		// Row 0 is the block's own language (see `suggestions`), so the highlight starts where
		// a bare Enter re-commits what is already set.
		activeIndex = 0;
		// A first guess at the trigger's position before the popout is measured: mounted at the
		// viewport's corner, focusing the field inside it would scroll the page up there.
		const anchor = chipEl?.getBoundingClientRect();
		if (anchor) {
			popoutAt = {
				x: Math.max(EDGE_MARGIN, anchor.right - 200),
				y: anchor.bottom + ANCHOR_GAP,
				maxHeight: MAX_POPOUT_HEIGHT
			};
		}
		void rendered().then(() => {
			// `preventScroll`: the gutter is already on screen, and a scroll here would arrive
			// as a real scroll event on the repositioning path below.
			inputEl?.focus({ preventScroll: true });
		});
	}

	function close(): void {
		if (popout === 'languages') popout = 'closed';
		fieldDraft?.end();
		fieldDraft = null;
	}

	// The press kept focus in the field, which closes with the picker, so the caret goes back.
	function toggleLanguages(): void {
		if (popout !== 'languages') {
			open();
			return;
		}
		close();
		onCancel(true);
	}

	function commit(value: string): void {
		const writable = !fieldDraft?.stale;
		close();
		if (!writable) return;
		// `text` is the picker's way of saying "no language"; the info string says it with ''.
		onCommit(value.trim() === 'text' ? '' : value);
	}

	function onFieldKeyDown(e: KeyboardEvent): void {
		// The field owns its keys while open: an Escape that closes it must not reach anything
		// else listening for one. An Enter or Escape during a composition belongs to the IME.
		e.stopPropagation();
		if (neverACommand(e)) return;
		if (e.key === 'Enter') {
			e.preventDefault();
			// A spelling a highlighter answers is a name, not a search: it commits as typed, so
			// `js` survives a picker whose rows are canonical. A moved highlight takes the row.
			const typed = draft.trim();
			const namesLanguage =
				!highlightMoved && typed !== '' && languageOwner(typed, activation) !== null;
			const row = rowMarked ? suggestions[activeIndex] : undefined;
			commit(namesLanguage ? typed : (row ?? (typed === '' ? language : typed)));
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			// With nothing marked yet, the first press marks the top row.
			const next = rowMarked ? activeIndex + 1 : 0;
			activeIndex = suggestions.length === 0 ? 0 : next % suggestions.length;
			highlightMoved = true;
			scrollActiveIntoView();
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			const previous = rowMarked ? activeIndex - 1 : -1;
			activeIndex =
				suggestions.length === 0 ? 0 : (previous + suggestions.length) % suggestions.length;
			highlightMoved = true;
			scrollActiveIntoView();
		}
	}

	// Only for keyboard travel: the highlight must stay on screen as it moves. Opening does
	// not call this: the menu opens at row 0, which is already in view.
	function scrollActiveIntoView(): void {
		void rendered().then(() => {
			listEl?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
		});
	}

	// A press outside the gutter and Escape close either popout through the menu presence; the
	// gutter's own buttons switch between them. Only Escape asks for the caret back.
	function dismissPicker(cause: MenuCloseCause): boolean {
		close();
		onCancel(cause === 'escape-key');
		return true;
	}

	// Tabbing out of the field is the one way to leave it that is not a press or Escape.
	function onFieldBlur(e: FocusEvent): void {
		if (popout !== 'languages') return;
		const next = e.relatedTarget;
		if (next instanceof Node && (railEl?.contains(next) || pickerEl?.contains(next))) return;
		close();
		onCancel(false);
	}

	async function runCopy(): Promise<void> {
		copied = await onCopy();
	}

	// The copied confirmation clears when the pointer or focus leaves the gutter, so the next
	// showing offers to copy again without a timer (G4.4).
	function clearCopied(): void {
		copied = false;
	}
	// Tabbing out of the gutter closes its menu too. Focus moving to an ancestor is how WebKit answers
	// a press on something unfocusable, and the menu presence judges that press.
	function onRailFocusOut(e: FocusEvent): void {
		const next = e.relatedTarget instanceof Node ? e.relatedTarget : null;
		if (next && (railEl?.contains(next) || menuEl?.contains(next))) return;
		clearCopied();
		if (next && railEl && !next.contains(railEl)) closeMenu();
	}

	function closeMenu(): void {
		if (popout === 'menu') popout = 'closed';
	}

	function toggleMenu(): void {
		if (popout === 'menu') {
			closeMenu();
			return;
		}
		close();
		openMenuItems = menuItems?.() ?? [];
		if (openMenuItems.length > 0) popout = 'menu';
	}

	function activateMenuItem(item: CodeMenuItem): void {
		if (item.disabled) return;
		closeMenu();
		item.run();
	}

	// Escape hands focus back to ⋮ only when a keyboard user had it inside the menu; a pointer
	// user's focus never left where it was.
	function dismissMenu(cause: MenuCloseCause): boolean {
		const hadFocus = menuEl?.contains(document.activeElement) ?? false;
		closeMenu();
		if (cause === 'escape-key' && hadFocus) menuButtonEl?.focus();
		return true;
	}

	// ── Popout placement ──────────────────────────────────────────────────────
	// Both popouts are `position: fixed`: an absolute one overhanging the last block would grow
	// the editor's scrollable area under the user.

	interface Placement {
		x: number;
		y: number;
		/** How much space the popout may take on the side it was placed, so a long list
		 *  scrolls inside that space instead of growing past the viewport edge. */
		maxHeight: number;
	}
	let popoutAt = $state<Placement | null>(null);

	const EDGE_MARGIN = 8;
	const ANCHOR_GAP = 6;
	/** Past this height a popout scrolls; the space actually available wins when it is smaller. */
	const MAX_POPOUT_HEIGHT = 320;

	/** Short of room below its trigger, a popout caps its height and scrolls rather than moving
	 *  above, so one gesture always opens the same way. */
	function placeAgainst(anchor: HTMLElement | undefined, popout: HTMLElement): Placement {
		const a = (anchor ?? popout).getBoundingClientRect();
		const size = popout.getBoundingClientRect();
		const roomBelow = window.innerHeight - a.bottom - ANCHOR_GAP - EDGE_MARGIN;
		const maxHeight = Math.min(MAX_POPOUT_HEIGHT, Math.max(120, roomBelow));
		const y = a.bottom + ANCHOR_GAP;
		const maxX = Math.max(EDGE_MARGIN, window.innerWidth - size.width - EDGE_MARGIN);
		const x = Math.min(Math.max(EDGE_MARGIN, a.right - size.width), maxX);
		return { x, y, maxHeight };
	}

	// A fixed popout does not move with the gutter, so it is placed again on every scroll and
	// resize; not closed, since focusing the field can itself scroll and would close the picker.
	$effect(() => {
		const anchor = popout === 'languages' ? chipEl : menuButtonEl;
		const el = popout === 'languages' ? pickerEl : popout === 'menu' ? menuEl : undefined;
		if (!el) {
			popoutAt = null;
			return;
		}
		const reposition = (): void => {
			popoutAt = placeAgainst(anchor, el);
		};
		reposition();
		window.addEventListener('scroll', reposition, { capture: true, passive: true });
		window.addEventListener('resize', reposition, { passive: true });
		return () => {
			window.removeEventListener('scroll', reposition, { capture: true });
			window.removeEventListener('resize', reposition);
		};
	});

	const popoutStyle = (at: Placement | null): string =>
		at
			? `left:${at.x}px;top:${at.y}px;max-height:${at.maxHeight}px`
			: 'left:0;top:0;visibility:hidden';

	// Whether a hook exists is the whole condition; see `EditorPolicies.onRunCode`.
	const showRun = $derived(editable && onRun !== undefined);
	const showMenu = $derived(menuItems !== undefined);
</script>

<!-- `group`, not `toolbar`, which would promise arrow keys between the controls. A press keeps
	focus in the block; Tab still reaches each button. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	bind:this={railEl}
	class="code-rail"
	class:code-rail-open={popout !== 'closed'}
	data-corner-control
	role="group"
	aria-label={CODE_RAIL_LABEL}
	onfocusout={onRailFocusOut}
	onmousedown={(e) => e.preventDefault()}
>
	<span bind:this={chipEl} class="code-lang-chip">
		<!-- A block that can't be edited names its language as a label: a button would be a tab
		     stop that opens nothing. -->
		{#if editable}
			<button
				type="button"
				class="code-lang-button"
				class:open={popout === 'languages'}
				aria-haspopup="listbox"
				aria-expanded={popout === 'languages'}
				aria-label={codeLanguageLabel(language)}
				onclick={toggleLanguages}
			>
				{language}<MenuIcon name="chevron-down" />
			</button>
		{:else}
			<span class="code-lang-label">{language}</span>
		{/if}
	</span>

	{#if showRun}
		<button type="button" class="code-rail-action" aria-label={CODE_RUN_LABEL} onclick={onRun}>
			<MenuIcon name="play" />
		</button>
	{/if}

	<button
		type="button"
		class="code-rail-action"
		aria-label={copied ? CODE_COPIED_LABEL : CODE_COPY_LABEL}
		onclick={runCopy}
		onpointerleave={clearCopied}
	>
		{#if copied}
			<MenuIcon name="check" />
		{:else}
			<MenuIcon name="copy" />
		{/if}
	</button>

	{#if showMenu}
		<button
			bind:this={menuButtonEl}
			type="button"
			class="code-rail-action"
			aria-label={CODE_MENU_LABEL}
			aria-haspopup="menu"
			aria-expanded={popout === 'menu'}
			onclick={toggleMenu}
		>
			<MenuIcon name="ellipsis-vertical" />
		</button>
	{/if}
</div>

{#if popout === 'languages'}
	<div
		bind:this={pickerEl}
		class="md-menu code-rail-popout code-lang-picker"
		style={popoutStyle(popoutAt)}
		{@attach menuPresence.track(dismissPicker, { edits: true, inside: () => [railEl] })}
	>
		<div class="code-lang-search">
			<MenuIcon name="search" />
			<input
				bind:this={inputEl}
				bind:value={draft}
				type="text"
				spellcheck="false"
				autocomplete="off"
				role="combobox"
				aria-expanded="true"
				aria-controls="code-lang-list"
				aria-label={CODE_LANGUAGE_FIELD}
				placeholder="Search for a language…"
				oninput={() => {
					filtering = true;
					highlightMoved = false;
					activeIndex = 0;
				}}
				onkeydown={onFieldKeyDown}
				onfocusout={onFieldBlur}
			/>
		</div>
		{#if suggestions.length > 0}
			<ul bind:this={listEl} id="code-lang-list" class="code-lang-list" role="listbox">
				{#each suggestions as name, i (name)}
					<li role="none">
						<button
							type="button"
							role="option"
							aria-selected={isCurrentLanguage(name)}
							data-active={rowMarked && i === activeIndex}
							tabindex="-1"
							onmouseenter={() => {
								highlightMoved = true;
								activeIndex = i;
							}}
							onmousedown={(e) => {
								// mousedown, not click: the field's blur would otherwise cancel the edit
								// before a click ever landed.
								e.preventDefault();
								commit(name);
							}}
						>
							<span class="code-lang-name">{name}</span>
							{#if isCurrentLanguage(name)}
								<span class="code-lang-check">
									<MenuIcon name="check" />
								</span>
							{/if}
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="code-lang-empty">No language matches</p>
		{/if}
	</div>
{/if}

<!-- Not marked as editing: a host's items may only read, so the menu opens in reading mode too. -->
{#if popout === 'menu'}
	<ul
		bind:this={menuEl}
		class="md-menu code-rail-popout code-rail-menu"
		role="menu"
		aria-label={CODE_MENU_LABEL}
		style={popoutStyle(popoutAt)}
		{@attach menuPresence.track(dismissMenu, { inside: () => [railEl] })}
		onmousedown={(e) => e.preventDefault()}
	>
		{#each openMenuItems as item (item.id)}
			<li role="none">
				<button
					type="button"
					role="menuitem"
					disabled={item.disabled}
					onclick={() => activateMenuItem(item)}
				>
					{item.label}
				</button>
			</li>
		{/each}
	</ul>
{/if}

<style>
	/* Positioned against the block host rather than inside the code box's scroller, so a
	   horizontal scroll leaves the controls where they are. */
	.code-rail {
		position: absolute;
		top: 12px;
		right: 8px;
		z-index: 1;
		display: flex;
		align-items: center;
		gap: 2px;
		font-size: 13px;
		line-height: 1;
		opacity: 0;
		pointer-events: none;
		transition: opacity 120ms ease-out;
	}

	/* Shown on block hover or focus, or while a popout is open; child and sibling combinators
	   keep an outer container's hover from showing a nested block's controls. */
	:global(.block-host:hover) > .code-rail,
	:global(.code-block:focus) ~ .code-rail,
	.code-rail:focus-within,
	.code-rail-open {
		opacity: 1;
		pointer-events: auto;
	}

	@media (prefers-reduced-motion: reduce) {
		.code-rail {
			transition: none;
		}
	}

	.code-lang-chip {
		display: flex;
		align-items: center;
	}

	button {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 3px;
		border: none;
		border-radius: 5px;
		background: transparent;
		color: var(--color-ui-muted);
		font: inherit;
		cursor: pointer;
	}

	.code-lang-button,
	.code-lang-label {
		padding: 4px 6px;
	}

	.code-lang-label {
		color: var(--color-ui-muted);
	}

	/* An open picker keeps its trigger lit, so the two read as one control. */
	.code-lang-button.open {
		background: var(--color-ui-faint);
		color: var(--color-text-secondary);
	}

	.code-rail-action {
		width: 24px;
		height: 24px;
		padding: 0;
	}

	button:hover:not(:disabled) {
		background: var(--color-ui-faint);
		color: var(--color-text-secondary);
	}

	button:focus-visible {
		outline: 1px solid var(--color-accent);
		outline-offset: -1px;
	}

	/* Panel, hairline, shadow, face and colour come from the shared `.md-menu` (editor.css);
	   this adds only the popouts' own layout. */
	.code-rail-popout {
		display: flex;
		flex-direction: column;
		min-width: 200px;
		margin: 0;
		list-style: none;
		overflow: hidden;
	}

	/* Search sits inside the menu rather than swapping the gutter's chip for a field: the chip
	   is a fixed box that never changes width, so opening the picker moves nothing. */
	.code-lang-search {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: 0 0 auto;
		margin: -4px -4px 4px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--menu-search-divider, rgba(255, 255, 255, 0.08));
		color: var(--color-ui-muted);
	}

	.code-lang-search input {
		flex: 1;
		min-width: 0;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--color-text-primary);
		font: inherit;
		font-size: 13px;
		outline: none;
	}

	.code-lang-search input::placeholder {
		color: var(--color-ui-dulled);
	}

	.code-lang-list {
		flex: 1 1 auto;
		margin: 0;
		padding: 0;
		list-style: none;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		scrollbar-color: var(--menu-scrollbar-thumb, rgba(255, 255, 255, 0.18)) transparent;
	}

	/* A hairline thumb, as the host app's list menus use, since the platform's default bar is
	   wider than the rows it sits beside. */
	.code-lang-list::-webkit-scrollbar {
		width: 1px;
	}
	.code-lang-list::-webkit-scrollbar-track {
		background: transparent;
	}
	.code-lang-list::-webkit-scrollbar-thumb {
		background: var(--menu-scrollbar-thumb, rgba(255, 255, 255, 0.18));
	}

	.code-rail-popout button {
		gap: 9px;
		width: 100%;
		justify-content: flex-start;
		padding: 7px 10px;
		border-radius: 5px;
		color: inherit;
		font: inherit;
		text-align: left;
		white-space: nowrap;
	}

	.code-lang-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* The check marks what is set, inline on its own row, in the text colour: the host app
	   colours no text with its accent, and its menus are what these copy. */
	.code-lang-check {
		display: inline-flex;
		flex-shrink: 0;
		color: var(--color-text-primary);
	}

	.code-rail-popout button:hover:not(:disabled),
	.code-lang-list button[data-active='true'] {
		background: var(--menu-item-hover, rgba(255, 255, 255, 0.07));
		color: inherit;
	}

	.code-rail-popout button:disabled {
		opacity: 0.4;
		cursor: default;
	}

	.code-lang-empty {
		margin: 0;
		padding: 7px 10px;
		color: var(--color-ui-dulled);
	}
</style>
