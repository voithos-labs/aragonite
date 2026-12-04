<script lang="ts">
	/**
	 * The editor's own formatting popover over a selection: a row of marks, then labelled rows
	 * for what acts on the whole selection. It reads the selection by block path, places itself by
	 * the rects of those blocks and runs commands by id; only the heading flyout's close goes through
	 * the editor's menu presence.
	 */
	import type { AnyBlockKind } from '../../core/nodes';
	import type { EditorEvents } from '../../editor-events';
	import type { EditorRects } from '../../editor-rects';
	import type { EditorSelection } from '../../selection/primitives';
	import { isCollapsed, normalize as normalizeSelection } from '../../selection/primitives';
	import { SELECTION_END } from '../../block-component';
	import { TOOLBAR_COMMANDS } from '../../schema/commands';
	import { SELECTION_TOOLBAR_LABEL } from '../../a11y-strings';
	import { keepFlyoutOnScreen } from './flyout-placement';
	import { runClipboardAction, type MenuClipboard } from './clipboard-actions';
	import type { Snippet } from 'svelte';
	import MenuIcon from './MenuIcon.svelte';
	import type { Icon, MenuIconName } from '../../menu-icons';
	import type { MenuPresence } from './menu-presence.svelte';
	import type { MenuEntry } from './BlockMenu.svelte';
	import type { ActionGroup, ActionRows, SelectionActions } from '../editor-root/selection-actions';

	interface ToolbarEditor {
		getSelection(): EditorSelection | null;
		getRects(): EditorRects;
		getBlockKindAt(path: number[]): AnyBlockKind | null;
		runCommand(commandId: string, arg?: unknown): boolean;
		canRunCommand(commandId: string): boolean;
		isCommandActive(commandId: string): boolean;
		getEvents(): EditorEvents;
	}

	// The bar: the three marks and the link. Beneath it, as rows: the heading picker, inline code
	// and copy. The bar sets the card's width.
	const MARKS: readonly { icon: MenuIconName; title: string; command: string; size: number }[] = [
		{ icon: 'bold', title: 'Bold (Ctrl/Cmd+B)', command: TOOLBAR_COMMANDS.toggleStrong, size: 16 },
		{
			icon: 'italic',
			title: 'Italic (Ctrl/Cmd+I)',
			command: TOOLBAR_COMMANDS.toggleEmphasis,
			size: 16
		},
		{
			icon: 'strikethrough',
			title: 'Strikethrough (Ctrl/Cmd+Shift+X)',
			command: TOOLBAR_COMMANDS.toggleStrikethrough,
			size: 16
		},
		{ icon: 'link', title: 'Edit link (Ctrl/Cmd+K)', command: TOOLBAR_COMMANDS.editLink, size: 10 }
	];
	const ROWS: readonly { icon: MenuIconName; label: string; command: string }[] = [
		{ icon: 'code', label: 'Inline code', command: TOOLBAR_COMMANDS.toggleCode }
	];
	const TURN_INTO_COMMAND = TOOLBAR_COMMANDS.setHeading;
	const TURN_INTO: readonly { label: string; level: number }[] = [
		{ label: 'Normal text', level: 0 },
		{ label: 'Heading 1', level: 1 },
		{ label: 'Heading 2', level: 2 },
		{ label: 'Heading 3', level: 3 }
	];
	const BUTTONS = [...MARKS, ...ROWS, { command: TURN_INTO_COMMAND }];
	// A finger's range has no chord and no phone menu, so its bar cuts and pastes as well as copies.
	const COPY = { action: 'copy', label: 'Copy', icon: 'copy' } as const;
	const DESK_CLIPBOARD = [COPY] as const;
	const FINGER_CLIPBOARD = [
		{ action: 'cut', label: 'Cut', icon: 'scissors' },
		COPY,
		{ action: 'paste', label: 'Paste', icon: 'clipboard' }
	] as const;
	const BAR_GAP = 6;
	// A selection handle's width and height, which a finger's bar keeps clear of.
	const HANDLE_ROOM = 44;

	let {
		editor,
		root,
		finger,
		formatting,
		clipboard,
		menuPresence,
		actions
	}: {
		editor: ToolbarEditor;
		root: HTMLElement | undefined;
		/** Whether the last press was a finger: the bar then sits above the range, clear of the
		 *  selection handles below it, and is that range's one menu, with Cut and Paste too. */
		finger: () => boolean;
		/** The `selectionToolbar` prop: off, a finger's range keeps the clipboard row alone. */
		formatting: () => boolean;
		/** What the Cut, Copy and Paste rows act through. */
		clipboard: MenuClipboard;
		menuPresence: MenuPresence;
		/** The plugins' actions whose capture is exactly the selection, each a row with a flyout;
		 *  captured per selection change, their rows asked only when the flyout opens. */
		actions: Pick<SelectionActions, 'wholeSelection' | 'rows'>;
	} = $props();

	let turnIntoOpen = $state(false);
	let actionGroups = $state.raw<ActionGroup[]>([]);
	/** The open action flyout: its row's index, its rows, and their entries as they land. */
	let actionOpen = $state.raw<{ at: number; rows: ActionRows; entries: MenuEntry[] } | null>(null);
	let blockKind = $state<string | null>(null);
	let placement = $state<Placement | null>(null);
	let declined = $state<ReadonlySet<string>>(new Set());
	let active = $state<ReadonlySet<string>>(new Set());
	let current: EditorSelection | null = null;
	let barEl: HTMLDivElement | undefined = $state();

	// A labelled row the editor refuses is dropped, where a mark only dims: the icons keep the
	// bar's shape, while a row that does nothing is noise over a selection it cannot act on.
	const rows = $derived(ROWS.filter((row) => !declined.has(row.command)));
	const offersHeading = $derived(!declined.has(TURN_INTO_COMMAND));
	// The editor took the phone's own menu away, so a finger's range keeps its clipboard row where
	// the formatting bar is off or the range's block takes no mark.
	const clipboardOnly = $derived(
		finger() && (!formatting() || MARKS.every((mark) => declined.has(mark.command)))
	);

	interface Placement {
		x: number;
		y: number;
		/** The selection's first rectangle, used when the bar has to go above it instead. */
		flipY: number;
		/** Where the first rectangle starts, the bar's left edge when it sits above. */
		flipX: number;
	}

	// The editor root's top is the line the bar may not cross: whatever the host draws above
	// the editor ends where the root begins.
	function topInset(): number {
		return Math.max(0, root?.getBoundingClientRect().top ?? 0);
	}

	// The document's own copy and cut, so a range the editor paints lands as the Markdown Ctrl+C
	// would write; a paste reads the clipboard into the focused block.
	function clip(action: 'cut' | 'copy' | 'paste'): void {
		void runClipboardAction(action, clipboard);
		placement = null;
	}

	// The bar's own size, measured once it is in the DOM, so the placement can keep it on screen:
	// pushed left at the right edge, moved above the selection when there is no room below.
	let size = $state<{ w: number; h: number } | null>(null);
	$effect(() => {
		if (!barEl || !placement) return;
		const rect = barEl.getBoundingClientRect();
		size = { w: rect.width, h: rect.height };
	});
	const shown = $derived.by(() => {
		if (!placement) return null;
		if (!size) return { x: placement.x, y: placement.y };
		const margin = 8;
		let { x, y } = placement;
		// A finger's bar keeps clear of the handles hanging below the range: above it where there
		// is room, otherwise past the end handle.
		const above = placement.flipY - size.h - BAR_GAP - HANDLE_ROOM;
		if (finger() && above >= topInset() + 4) {
			x = placement.flipX;
			y = above;
		} else if (finger()) x += HANDLE_ROOM;
		if (x + size.w > window.innerWidth - margin)
			x = Math.max(margin, window.innerWidth - margin - size.w);
		if (y + size.h > window.innerHeight - margin)
			y = Math.max(topInset() + 4, placement.flipY - size.h - BAR_GAP);
		return { x, y };
	});

	$effect(() => editor.getEvents().on('selectionChange', update));

	// Shown only once the drag is over, since a bar moving under the pointer is in the way;
	// watched at the document, where the drag can end anywhere.
	let pointerHeld = false;
	$effect(() => {
		// A pointer-down on the bar itself is a button, not a drag: watching for its release
		// would re-place the bar, and close its flyout, under the click that follows.
		const down = (e: PointerEvent) => {
			if (e.button === 0 && !barEl?.contains(e.target as Node)) pointerHeld = true;
		};
		// Placed from the range the editor last reported; a release that still moves the range
		// reports again through `selectionChange`, which re-places.
		const up = () => {
			if (!pointerHeld) return;
			pointerHeld = false;
			if (current) update(current);
		};
		document.addEventListener('pointerdown', down, true);
		document.addEventListener('pointerup', up, true);
		document.addEventListener('pointercancel', up, true);
		return () => {
			document.removeEventListener('pointerdown', down, true);
			document.removeEventListener('pointerup', up, true);
			document.removeEventListener('pointercancel', up, true);
		};
	});

	// Hidden while anything is dragged on the page: a drop under the bar would land on it.
	let dragging = $state(false);
	$effect(() => {
		const end = () => (dragging = false);
		// A start the page cancels runs no drag. A drag that runs ends at the node it began on, even
		// one its drop took away, which no listener on the page then hears.
		const start = (e: DragEvent) => {
			if (e.defaultPrevented) return;
			dragging = true;
			e.target?.addEventListener('dragend', end, { once: true });
		};
		document.addEventListener('dragstart', start);
		document.addEventListener('dragend', end, true);
		return () => {
			document.removeEventListener('dragstart', start);
			document.removeEventListener('dragend', end, true);
		};
	});

	// The editor's own right-click menu takes the selection's spot; two panels over one range read
	// as a glitch, so the bar hides while it is open and comes back where the selection still is.
	let menuOpen = false;
	$effect(() =>
		editor.getEvents().on('menuChange', (open) => {
			menuOpen = open;
			if (open) placement = null;
			else if (current) update(current);
		})
	);

	// Sticky with the text: the rects are viewport coordinates, so a scroll or resize moves the
	// selection under the bar and the bar re-measures. Scroll already arrives once per frame.
	$effect(() => {
		const reanchor = () => {
			// Same gates as a selection change: a scroll mid-drag (autoscroll included) must not
			// bring the bar out before the release does.
			if (current) placement = shownOver(current);
		};
		window.addEventListener('scroll', reanchor, { capture: true, passive: true });
		window.addEventListener('resize', reanchor, { passive: true });
		return () => {
			window.removeEventListener('scroll', reanchor, { capture: true });
			window.removeEventListener('resize', reanchor);
		};
	});

	function update(selection: EditorSelection | null): void {
		current = selection;
		closeFlyouts();
		blockKind = selection ? editor.getBlockKindAt(normalizeSelection(selection).start.path) : null;
		// Asked per selection change, not per render: the answers are snapshots of this selection.
		// A caret gets no bar, so a keystroke asks nothing.
		const ranged = selection !== null && !isCollapsed(selection);
		declined = new Set(
			BUTTONS.filter((b) => ranged && !editor.canRunCommand(b.command)).map((b) => b.command)
		);
		active = new Set(
			BUTTONS.filter((b) => ranged && editor.isCommandActive(b.command)).map((b) => b.command)
		);
		actionGroups = selection ? actions.wholeSelection() : [];
		placement = selection ? shownOver(selection) : null;
	}

	// The editor decides where the bar belongs: over a code fence or an equation's source it
	// refuses every mark, and a bar of greyed-out buttons is worse than none.
	function shownOver(selection: EditorSelection): Placement | null {
		if (menuOpen || pointerHeld) return null;
		if (!clipboardOnly && MARKS.every((mark) => declined.has(mark.command))) return null;
		return place(selection);
	}

	function place(selection: EditorSelection): Placement | null {
		const { start, end } = normalizeSelection(selection);
		const sameBlock = start.path.join('.') === end.path.join('.');
		if (!sameBlock) {
			// The bar hangs off where the selection ends; the start block's remaining range, then
			// its whole box, are the fallbacks when the end block yields no rectangle.
			const rects = editor.getRects();
			// A cell endpoint names the cell the range ends in; a text offset ends before its character.
			const endRects = end.cellCoordinate
				? rects.rangeRects(end.path, end.offset, end.offset + 1)
				: end.offset > 0
					? rects.rangeRects(end.path, 0, end.offset)
					: [];
			const anchored = endRects.length
				? endRects
				: rects.rangeRects(start.path, start.offset, SELECTION_END);
			const measured = anchored.length ? anchored : rects.rangeRects(start.path, 0, SELECTION_END);
			return measured.length ? belowRight(measured) : null;
		}
		// A rectangle inside one table shares the table's path and holds cell indices on endpoints
		// the cross-block flag need not set, so the kind is what rules it out, not the flag.
		if (editor.getBlockKindAt(start.path) === 'table') return null;
		if (start.offset === end.offset) return null;
		const rects = editor.getRects().rangeRects(start.path, start.offset, end.offset);
		return rects.length ? belowRight(rects) : null;
	}

	/** Below the selection's last line and right of where it ends, never over the text; the
	 *  clamp above moves it left or above when there is no room. */
	function belowRight(rects: DOMRect[]): Placement | null {
		const first = rects[0];
		const last = rects[rects.length - 1];
		// Scrolled out from under whatever the host draws above, or off the bottom: nowhere to go.
		if (last.bottom < topInset() || first.top > window.innerHeight) return null;
		return {
			x: last.right + BAR_GAP,
			y: last.bottom + BAR_GAP,
			flipY: first.top,
			flipX: first.left
		};
	}

	// One flyout at a time. Closing an action's tells its rows, so a pick still waiting writes nothing.
	function closeFlyouts(): void {
		turnIntoOpen = false;
		actionOpen?.rows.closed();
		actionOpen = null;
	}
	// A click opens and never toggles, since a pointer's click lands after its hover opened it.
	function openTurnInto(): void {
		if (turnIntoOpen) return;
		closeFlyouts();
		turnIntoOpen = true;
	}
	function openAction(at: number): void {
		if (actionOpen?.at === at) return;
		closeFlyouts();
		const rows = actions.rows(
			[actionGroups[at]],
			() =>
				void (actionOpen === open && (actionOpen = open = { ...open, entries: rows.entries() })),
			() => void (actionOpen === open && closeFlyouts())
		);
		let open = { at, rows, entries: rows.entries() };
		actionOpen = open;
	}
	// A finger leaves the bar after every tap, before that tap's click, so only a mouse closes it.
	function closeOnLeave(): void {
		if (!finger()) closeFlyouts();
	}
	// Escape and a press outside the bar close the flyout; the bar stays over the selection.
	function closeFlyout(): boolean {
		closeFlyouts();
		return true;
	}

	// The command id, not a made-up keystroke: a host rebind moves the shortcut and leaves the
	// button. A refused run means what the bar assumed has changed, so the bar hides.
	function fire(command: string, arg?: unknown): void {
		closeFlyouts();
		if (!editor.runCommand(command, arg)) placement = null;
	}
</script>

<!-- A labelled row whose flyout hangs beside it, opened by a hover or a click. -->
{#snippet flyoutRow(
	row: { icon?: Icon; label: string; testid: string; open: boolean; show: () => void },
	items: Snippet
)}
	<div class="selection-toolbar-row" role="presentation" onpointerenter={row.show}>
		<button
			type="button"
			class="md-menu-item"
			data-testid={row.testid}
			aria-haspopup="menu"
			aria-expanded={row.open}
			onmousedown={(e) => e.preventDefault()}
			onclick={row.show}
		>
			<span class="md-menu-icon"
				>{#if row.icon}<MenuIcon name={row.icon} size={14} />{/if}</span
			>
			<span class="selection-toolbar-label">{row.label}</span>
			<span class="md-menu-icon"><MenuIcon name="chevron-right" size={13} /></span>
		</button>
		{#if row.open}
			<div
				class="md-menu selection-toolbar-flyout"
				role="menu"
				{@attach keepFlyoutOnScreen}
				{@attach menuPresence.trackUncounted(closeFlyout, {
					edits: true,
					inside: () => [barEl]
				})}
			>
				{@render items()}
			</div>
		{/if}
	</div>
{/snippet}

{#if shown}
	<div
		bind:this={barEl}
		class="md-menu selection-toolbar"
		data-testid="selection-toolbar"
		style:left="{shown.x}px"
		style:top="{shown.y}px"
		style:visibility={dragging ? 'hidden' : null}
		role="toolbar"
		aria-label={SELECTION_TOOLBAR_LABEL}
		tabindex="-1"
		onpointerleave={closeOnLeave}
	>
		{#if !clipboardOnly}
			<div class="selection-toolbar-marks">
				{#each MARKS as button (button.command)}
					<button
						type="button"
						class="md-menu-item selection-toolbar-mark"
						data-testid="toolbar-{button.command}"
						title={button.title}
						disabled={declined.has(button.command)}
						aria-pressed={active.has(button.command)}
						onmousedown={(e) => e.preventDefault()}
						onclick={() => fire(button.command)}
					>
						<MenuIcon name={button.icon} size={button.size} />
					</button>
				{/each}
			</div>
			<div class="md-menu-divider" aria-hidden="true"></div>
			{#each actionGroups as group, g (g)}
				{#snippet actionRows()}
					{#each actionOpen?.entries ?? [] as entry (entry.id)}
						<button
							type="button"
							class="md-menu-item"
							role="menuitem"
							disabled={entry.disabled}
							onmousedown={(e) => e.preventDefault()}
							onclick={() => actionOpen?.rows.pick(entry.id)}
						>
							{#if entry.icon}<span class="md-menu-icon"
									><MenuIcon name={entry.icon} size={14} /></span
								>{/if}
							<span class="selection-toolbar-label">{entry.label}</span>
						</button>
					{/each}
				{/snippet}
				{@render flyoutRow(
					{
						icon: group.action.icon,
						label: group.action.label,
						testid: `toolbar-action-${g}`,
						open: actionOpen?.at === g,
						show: () => openAction(g)
					},
					actionRows
				)}
			{/each}
			{#if offersHeading}
				{#snippet headings()}
					{#each TURN_INTO as option (option.level)}
						{@const chosen = option.level === 0 ? blockKind === 'paragraph' : false}
						<button
							type="button"
							class="md-menu-item"
							role="menuitemradio"
							data-testid="toolbar-set-heading-{option.level}"
							aria-checked={chosen}
							onmousedown={(e) => e.preventDefault()}
							onclick={() => fire(TURN_INTO_COMMAND, option.level)}
						>
							<span class="selection-toolbar-label">{option.label}</span>
							{#if chosen}<span class="md-menu-icon"><MenuIcon name="check" size={13} /></span>{/if}
						</button>
					{/each}
				{/snippet}
				{@render flyoutRow(
					{
						icon: 'heading',
						label: 'Set heading',
						testid: 'toolbar-set-heading',
						open: turnIntoOpen,
						show: openTurnInto
					},
					headings
				)}
			{/if}
			{#each rows as row (row.command)}
				<button
					type="button"
					class="md-menu-item"
					data-testid="toolbar-{row.command}"
					aria-pressed={active.has(row.command)}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => fire(row.command)}
				>
					<span class="md-menu-icon"><MenuIcon name={row.icon} size={14} /></span>
					<span class="selection-toolbar-label">{row.label}</span>
					{#if active.has(row.command)}<span class="md-menu-icon"
							><MenuIcon name="check" size={13} /></span
						>{/if}
				</button>
			{/each}
		{/if}
		{#each finger() ? FINGER_CLIPBOARD : DESK_CLIPBOARD as row (row.action)}
			<button
				type="button"
				class="md-menu-item"
				data-testid="toolbar-{row.action}"
				onmousedown={(e) => e.preventDefault()}
				onclick={() => clip(row.action)}
			>
				<span class="md-menu-icon"><MenuIcon name={row.icon} size={14} /></span>
				<span>{row.label}</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	/* The panel and its rows are the shared `.md-menu` family (editor.css); only the marks row
	   and where the flyout hangs are this popover's own. */
	.selection-toolbar {
		z-index: 100;
		min-width: 0;
		width: calc(4 * 34px + 3 * 2px + 2 * 6px);
		white-space: nowrap;
	}
	.selection-toolbar-marks {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 2px;
	}
	.selection-toolbar-mark {
		flex: 0 0 34px;
		justify-content: center;
		width: 34px;
		height: 30px;
		padding: 0;
		color: var(--color-ui-muted);
	}
	.selection-toolbar-mark:hover:not(:disabled),
	.selection-toolbar-mark[aria-pressed='true'] {
		color: var(--color-text-primary);
	}
	/* The marks are serif letters; a Lucide outline beside them needs a heavier stroke to weigh
	   the same. */
	.selection-toolbar-mark :global(svg) {
		stroke-width: 2.2;
	}
	.selection-toolbar-row {
		position: relative;
	}
	.selection-toolbar-label {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.selection-toolbar-flyout {
		position: absolute;
		left: 100%;
		top: -4px;
		margin-left: 4px;
		min-width: 150px;
	}
</style>
