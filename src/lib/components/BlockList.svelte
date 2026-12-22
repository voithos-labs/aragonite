<script lang="ts">
	import { getContext } from 'svelte';
	import type { AmbientPrefix, BlockComponent, TitleRowLook } from '../block-component';
	import type { BlockEditActions, FocusActions } from '../action-contracts';
	import type { NodeView } from '../core/node-views';
	import {
		BLOCK_EDIT_KEY,
		EDITOR_SERVICES_KEY,
		FOCUS_KEY,
		type EditorServices
	} from '../editor-keys';
	import type { WindowResult } from '../windowing/block-window.svelte';
	import type { RefSlots } from '../block-lists/child-refs';
	import { isProseKind } from '../core/inline';
	import { gapEligibleAmong } from '../selection/gap-caret';
	import { pathsEqual } from '../selection/path-math';
	import { windowSlicer } from '../windowing/window-slice';
	import { useWindowFloor } from '../windowing/use-window-floor.svelte';
	import BlockHost from './BlockHost.svelte';
	import GapCaret from './GapCaret.svelte';

	// `slots` comes from the owner, since a `bind:` array falls out of step when two effects
	// write it. `reordersFrom` is the first child a drag reorders, null where none moves.
	let {
		children,
		blockIds,
		slots,
		parentPath = [],
		ambientPrefixForFirst = '',
		titleRowForFirst = undefined,
		window: win = undefined,
		reordersFrom = null
	}: {
		children: readonly NodeView[];
		blockIds: readonly string[];
		slots: RefSlots<BlockComponent>;
		parentPath?: number[];
		ambientPrefixForFirst?: AmbientPrefix;
		titleRowForFirst?: TitleRowLook;
		window?: WindowResult;
		reordersFrom?: number | null;
	} = $props();

	let active = $derived(win?.active ?? false);
	const sliceWindow = windowSlicer<NodeView>();
	let slice = $derived(sliceWindow(children, blockIds, win));
	let start = $derived(slice.start);
	let end = $derived(slice.end);

	let listEl: HTMLElement | undefined = $state();
	useWindowFloor(
		() => listEl,
		() => win,
		getContext<EditorServices | undefined>(EDITOR_SERVICES_KEY)?.scrollOwner.afterMeasures
	);

	// Optional, like BlockHost's reads: a list mounted alone in a test has no editor context.
	const selection = getContext<EditorServices | undefined>(EDITOR_SERVICES_KEY)?.selection;
	const focusActions = getContext<FocusActions | undefined>(FOCUS_KEY);
	const blockEdit = getContext<BlockEditActions | undefined>(BLOCK_EDIT_KEY);

	// Only a prose first child gets the container's marker prefix: one that counted it without
	// painting it would hold an offset with no bytes behind it.
	function ambientFor(node: NodeView): AmbientPrefix {
		return isProseKind(node.kind) ? ambientPrefixForFirst : '';
	}

	// A gap an arrow, a click or an undo stored draws only while the kinds now beside it still open
	// it, since a write can change them under it; one a removal held stands whatever faces it.
	let gapIndex = $derived.by(() => {
		const gap = selection?.gapCaret;
		if (!gap || !pathsEqual(gap.parentPath, parentPath)) return null;
		if (gap.index < start || gap.index > end) return null;
		const open = gap.held || gapEligibleAmong(children, gap.index, parentPath.length > 0);
		return open ? gap.index : null;
	});
</script>

<!-- A nested reorderable list marks itself, so a drag inside it can show its bounds. -->
<div
	class="block-list"
	data-reorder-scope={reordersFrom !== null && parentPath.length > 0 ? '' : undefined}
	bind:this={listEl}
>
	{#if active}
		<div class="vr-spacer" style="height: {win!.topSpacerPx}px"></div>
	{/if}
	{#each slice.entries as entry (entry.id)}
		{#if gapIndex === entry.index}
			<GapCaret index={entry.index} {focusActions} {blockEdit} />
		{/if}
		<BlockHost
			node={entry.node}
			index={entry.index}
			id={entry.id}
			{parentPath}
			ambientPrefix={entry.index === 0 ? ambientFor(entry.node) : ''}
			titleRow={entry.index === 0 ? titleRowForFirst : undefined}
			{slots}
			reorderable={reordersFrom !== null && entry.index >= reordersFrom}
		/>
	{/each}
	<!-- A gap caret at the end of the rendered range, which may be before an unmounted block. -->
	{#if gapIndex === end}
		<GapCaret index={end} {focusActions} {blockEdit} />
	{/if}
	{#if active}
		<div class="vr-spacer" style="height: {win!.bottomSpacerPx}px"></div>
	{/if}
</div>

<style>
	.block-list {
		display: flex;
		flex-direction: column;
	}
	.vr-spacer {
		flex: 0 0 auto;
	}
</style>
