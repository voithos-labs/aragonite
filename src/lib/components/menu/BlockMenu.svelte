<script lang="ts" module>
	/**
	 * A list menu the editor opens at a point: a block's context menu (rows run
	 * that kind's registered actions) and the prose menu's clipboard rows with its "Insert block"
	 * flyout (rows insert Markdown into a new paragraph). Pointer- and keyboard-driven without
	 * ever taking focus, so the caret it acts on stays exactly where it is.
	 */
	import type { Icon } from '../../menu-icons';
	import { neverACommand } from '../../browser/composition';

	export interface MenuEntry {
		id: string;
		label: string;
		icon?: Icon;
		danger?: boolean;
		disabled?: boolean;
		/** A separator row; nothing else on the entry is read. */
		divider?: boolean;
		/** A flyout: hover or ArrowRight opens these beside the row; a pick is one of their ids. */
		children?: MenuEntry[];
	}
</script>

<script lang="ts">
	import { followAnchor } from './menu-anchor.svelte';
	import { BLOCK_MENU_LABEL } from '../../a11y-strings';
	import { keepFlyoutOnScreen } from './flyout-placement';
	import MenuIcon from './MenuIcon.svelte';
	import type { MenuPresence } from './menu-presence.svelte';

	let {
		x,
		y,
		anchor,
		items,
		label = BLOCK_MENU_LABEL,
		onPick,
		onPointer,
		onClose,
		takesKeys,
		menuPresence
	}: {
		x: number;
		y: number;
		/** Where the open point is now, re-read on scroll and resize so the menu stays on it. */
		anchor?: () => { x: number; y: number } | null;
		items: MenuEntry[];
		label?: string;
		onPick: (id: string) => void;
		onPointer?: (inside: boolean) => void;
		onClose: () => void;
		/** Whether ArrowUp, ArrowDown and Enter go to the menu rather than the caret. */
		takesKeys: boolean;
		menuPresence: MenuPresence;
	} = $props();

	let menuEl: HTMLDivElement | undefined = $state();
	let activeIndex = $state(0);
	/** The open flyout: the index of its parent row, and the active child inside it. */
	let flyout = $state<{ row: number; child: number } | null>(null);
	const selectable = $derived(items.map((item, i) => (item.divider || item.disabled ? -1 : i)));
	function step(from: number, delta: number): number {
		const n = items.length;
		let i = from;
		for (let k = 0; k < n; k++) {
			i = (i + delta + n) % n;
			if (selectable[i] !== -1) return i;
		}
		return from;
	}
	function pick(entry: MenuEntry): void {
		if (entry.disabled || entry.divider) return;
		if (entry.children) {
			flyout = { row: items.indexOf(entry), child: 0 };
			return;
		}
		onPick(entry.id);
	}

	// The menu presence closes both on a press outside and on Escape, which the menu takes.
	function dismiss(): boolean {
		onClose();
		return true;
	}
	function dismissFlyout(): boolean {
		flyout = null;
		return true;
	}

	// svelte-ignore state_referenced_locally
	const place = followAnchor(x, y, () => anchor?.() ?? null);

	// Keys are read at the document in the capture phase: the block with the caret keeps focus,
	// and the menu answers first while it is open. Anything it ignores reaches the editor.
	$effect(() => {
		// Keys the menu takes stop here: the block with the caret would otherwise get the same
		// keystroke (an Enter splitting the block the menu is about to insert into).
		const claim = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopImmediatePropagation();
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (!takesKeys || neverACommand(e)) return;
			if (e.altKey || e.ctrlKey || e.metaKey) return;
			const open = flyout;
			const children = open ? (items[open.row].children ?? []) : [];
			switch (e.key) {
				case 'ArrowDown':
				case 'ArrowUp': {
					claim(e);
					const delta = e.key === 'ArrowDown' ? 1 : -1;
					if (open)
						flyout = { ...open, child: (open.child + delta + children.length) % children.length };
					else activeIndex = step(activeIndex, delta);
					return;
				}
				case 'ArrowRight':
					if (items[activeIndex]?.children) {
						claim(e);
						flyout = { row: activeIndex, child: 0 };
					}
					return;
				case 'ArrowLeft':
					if (open) {
						claim(e);
						flyout = null;
					}
					return;
				case 'Enter':
					claim(e);
					if (open) pick(children[open.child]);
					else pick(items[activeIndex]);
					return;
			}
		};
		document.addEventListener('keydown', onKeyDown, true);
		return () => document.removeEventListener('keydown', onKeyDown, true);
	});
</script>

<!-- No tabindex: the menu never takes focus, and its keys are read at the document above. -->
<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
	bind:this={menuEl}
	class="md-menu block-menu"
	role="menu"
	aria-label={label}
	{@attach menuPresence.track(dismiss, { edits: true, takesKeys: () => takesKeys })}
	{@attach place.attach}
	style:left="{place.left}px"
	style:top="{place.top}px"
	onpointerenter={() => onPointer?.(true)}
	onpointerleave={() => onPointer?.(false)}
>
	{#each items as item, i (item.id)}
		{#if item.divider}
			<div class="md-menu-divider" role="separator"></div>
		{:else}
			<div class="block-menu-row" role="presentation">
				<button
					type="button"
					role="menuitem"
					tabindex="-1"
					class="md-menu-item block-menu-item"
					class:block-menu-danger={item.danger}
					disabled={item.disabled}
					data-active={i === activeIndex ? 'true' : undefined}
					data-testid="block-menu-{item.id}"
					aria-haspopup={item.children ? 'menu' : undefined}
					aria-expanded={item.children ? flyout?.row === i : undefined}
					onmousedown={(e) => e.preventDefault()}
					onpointerenter={() => {
						activeIndex = i;
						flyout = item.children ? { row: i, child: 0 } : null;
					}}
					onclick={() => pick(item)}
				>
					{#if item.icon}<span class="md-menu-icon"><MenuIcon name={item.icon} /></span>{/if}
					<span class="block-menu-label">{item.label}</span>
					{#if item.children}<span class="md-menu-icon">
							<MenuIcon name="chevron-right" size={13} />
						</span>{/if}
				</button>
				{#if item.children && flyout?.row === i}
					<div
						class="md-menu block-menu block-menu-flyout"
						role="menu"
						{@attach keepFlyoutOnScreen}
						{@attach menuPresence.track(dismissFlyout, { edits: true, inside: () => [menuEl] })}
					>
						{#each item.children as child, j (child.id)}
							<button
								type="button"
								role="menuitem"
								tabindex="-1"
								class="md-menu-item block-menu-item"
								disabled={child.disabled}
								data-active={flyout.child === j ? 'true' : undefined}
								data-testid="block-menu-{child.id}"
								onmousedown={(e) => e.preventDefault()}
								onpointerenter={() => (flyout = { row: i, child: j })}
								onclick={() => pick(child)}
							>
								{#if child.icon}<span class="md-menu-icon">
										<MenuIcon name={child.icon} />
									</span>{/if}
								<span class="block-menu-label">{child.label}</span>
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	{/each}
</div>

<style>
	/* The panel and its rows are the shared `.md-menu` family (editor.css). */
	.block-menu {
		min-width: 188px;
	}
	.block-menu-row {
		position: relative;
	}
	.block-menu-label {
		flex: 1;
	}
	/* The submenu: a second panel hung off the row's right edge. */
	.block-menu-flyout {
		position: absolute;
		left: 100%;
		top: -4px;
		margin-left: 4px;
	}
	.block-menu-danger,
	.block-menu-danger .md-menu-icon {
		color: var(--color-error);
	}
</style>
