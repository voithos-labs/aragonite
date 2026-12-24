<script lang="ts">
	import { getContext, setContext } from 'svelte';
	import type { ListContext } from '../../../action-contracts';
	import type { NodeView } from '../../../core/node-views';
	import { markerWidthsOf } from '../../../core/parsers/list';
	import { EDITOR_SERVICES_KEY, LIST_CONTEXT_KEY, type EditorServices } from '../../../editor-keys';
	import { createListContext } from '../../../editor-actions/list-context';
	import { createListOverrides } from '../../../editor-actions/list-overrides';
	import { useContainerWindowing } from '../../../windowing/use-container-windowing.svelte';
	import { windowSlicer } from '../../../windowing/window-slice';
	import { useWindowFloor } from '../../../windowing/use-window-floor.svelte';
	import { createContainerActions } from '../../../editor-actions/nested/container-actions';
	import { createContainerBlockComponent } from '../../../editor-actions/container-block-component';
	import ListItemBlock from './ListItemBlock.svelte';
	import { markerColumn } from './marker-column';
	import { childPaths } from '../../../selection/path-math';
	import { hidesMarkers } from '../../../presentation-mode';
	import type { ChildList } from '../../../block-lists/child-list';

	let { node, index, myPath = [] }: { node: NodeView; index: number; myPath?: number[] } = $props();
	const itemPath = childPaths();

	const { controller, selection, caretWriter, scrollOwner } =
		getContext<EditorServices>(EDITOR_SERVICES_KEY);

	let boxEl: HTMLElement | undefined = $state();

	// Read before this list provides its own below.
	const parentListContext = getContext<ListContext | undefined>(LIST_CONTEXT_KEY);

	const {
		scope,
		state: listState,
		parent,
		reading
	} = createContainerActions({
		getNode: () => node,
		getIndex: () => index,
		getPath: () => myPath,
		parentListContext,
		overrides: ({ scope, parent }) =>
			createListOverrides({ scope, parentBlockEdit: parent.blockEdit }),
		childList: () => childList
	});

	const listContext = createListContext({
		scope,
		getLineEnding: () => parent.containerEdit.lineEnding(),
		state: listState,
		parentBlockEdit: parent.blockEdit,
		parentFocus: parent.focus,
		parentListContext,
		controller,
		reading
	});

	setContext(LIST_CONTEXT_KEY, listContext);

	// ── Virtual rendering (item windowing) ──────────────────────────────

	const windowing = useContainerWindowing({
		getParentPath: () => myPath,
		getChildren: () => node.children ?? [],
		getChildIds: () => listState.innerBlockIds,
		getBytes: () => ({ raw: node.raw, spans: node.childSpans }),
		// The .list-block is the content origin: it holds the spacers and the items.
		getListEl: () => boxEl ?? null
	});

	let win = $derived(windowing.window);
	useWindowFloor(
		() => boxEl,
		() => win,
		scrollOwner.afterMeasures
	);
	const sliceWindow = windowSlicer<NodeView>();
	let slice = $derived(sliceWindow(node.children ?? [], listState.innerBlockIds, win));

	const column = $derived(markerColumn(markerWidthsOf(node), hidesMarkers(reading.mode())));

	const childList: ChildList = {
		count: () => node.children?.length ?? 0,
		refs: listState.refSlots,
		windowing
	};

	// ── BlockComponent interface ────────────────────────────────────────

	export const containerApi = createContainerBlockComponent({
		selection,
		caretWriter,
		reading,
		get innerBlockRefs() {
			return listState.innerBlockRefs;
		},
		childList,
		get node() {
			return node;
		}
	});
</script>

<!-- The items reorder among themselves, which the drag reads off this mark. -->
<div class="list-block" data-reorder-scope style:--md-list-column={column} bind:this={boxEl}>
	{#if win.active}
		<div class="vr-spacer" style="height: {win.topSpacerPx}px"></div>
	{/if}
	{#each slice.entries as entry (entry.id)}
		<ListItemBlock
			node={entry.node}
			index={entry.index}
			id={entry.id}
			myPath={itemPath(myPath, entry.index)}
			itemCount={(node.children ?? []).length}
			slots={listState.refSlots}
		/>
	{/each}
	{#if win.active}
		<div class="vr-spacer" style="height: {win.bottomSpacerPx}px"></div>
	{/if}
</div>

<style>
	.list-block {
		margin: 4px 0;
	}
</style>
