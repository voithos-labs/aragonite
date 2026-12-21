import { getContext, onDestroy, setContext } from 'svelte';
import {
	CHILD_MEASURE_KEY,
	EDITOR_DOC_KEY,
	EDITOR_SERVICES_KEY,
	type ChildMeasureChannel,
	type EditorDoc,
	type EditorServices
} from '../editor-keys';
import type { NodeView } from '../core/node-views';
import type { ContainerBytes } from './child-bytes';
import { measureAfterRender, type RootListScroll } from './scroll-owner';
import { laidOutBox, observeResize } from './observe-resize';
import { assertInvariant } from '@voithos-labs/aragonite/dev-checks';
import { foreignMeasureViolation } from '../invariants/measures-in-own-list';
import {
	collapsedWindow,
	createListWindowing,
	type FollowWrites,
	type ListScrollWrites,
	type ListWindowing
} from './list-windowing.svelte';

export interface ContainerWindowingOpts {
	/** This list's path. */
	getParentPath: () => number[];
	getChildren: () => readonly NodeView[];
	getChildIds: () => readonly string[];
	/** The element that scrolls with this list's children. Never the viewport. */
	getListEl: () => HTMLElement | null;
	/** True while collapsed; see `ListWindowingDeps.isCollapsed`. */
	isCollapsed?: () => boolean;
	/** The container's own bytes; see `ListWindowingDeps.getBytes`. */
	getBytes: () => ContainerBytes;
}

/** One windowing unit per nested container, whether it renders a `BlockList` or its own
 *  `{#each}`. Call synchronously during component init, since it reads and sets context. */
export function useContainerWindowing(opts: ContainerWindowingOpts): ListWindowing {
	return windowingUnit(opts);
}

/** A container whose children all stay mounted: no height table and no level in the list tree, so
 *  the editor reads its box as one block. Call during component init, as `useContainerWindowing`. */
export function useMountedChildren(isCollapsed: () => boolean) {
	// Its children measure into no table; the list above measures the container's box.
	setContext(CHILD_MEASURE_KEY, undefined);
	return {
		get window() {
			return isCollapsed() ? collapsedWindow : undefined;
		},
		revealChild: async () => {},
		isInWindow: (index: number) => index === 0 || !isCollapsed()
	};
}

/** The editor root's windowing, and the one height correction the header slot shares, which
 *  re-places a held target. Null without the editor's services, as in a harness. */
export function useRootWindowing(
	opts: Pick<ContainerWindowingOpts, 'getChildren' | 'getChildIds' | 'getListEl'>
): { windowing: ListWindowing; scroll: RootListScroll | null } {
	const scrollOwner = getContext<EditorServices | undefined>(EDITOR_SERVICES_KEY)?.scrollOwner;
	const { listTree, followWrites } = getContext<EditorDoc>(EDITOR_DOC_KEY);
	const windowing = windowingUnit({ ...opts, getParentPath: () => [], follow: followWrites });
	let scroll: RootListScroll | null = null;
	if (scrollOwner && listTree) {
		scroll = scrollOwner.resolveTargetsWith({
			resolve: listTree.resolve,
			holdForRound: listTree.holdForRound,
			follow: listTree.follow,
			mountTop: listTree.mountTop,
			pathAt: listTree.pathAt,
			syncScrollTop: () => windowing.syncScrollTop()
		});
		onDestroy(scroll.uninstall);
	}
	return { windowing, scroll };
}

/** A container passes its bytes, the root the editor's writes. */
type UnitOpts = Omit<ContainerWindowingOpts, 'getBytes'> &
	({ getBytes: () => ContainerBytes } | { follow: FollowWrites | undefined });

function windowingUnit(opts: UnitOpts): ListWindowing {
	const {
		heightOracle: oracle,
		scrollport: getPort,
		focusedPath: getFocusPath,
		widthVersion: getWidthVersion,
		viewportHeightVersion: getViewportHeightVersion,
		listTree
	} = getContext<EditorDoc>(EDITOR_DOC_KEY);
	const scrollOwner = getContext<EditorServices | undefined>(EDITOR_SERVICES_KEY)?.scrollOwner;
	// A bare mount has no owner: its heights land, and nothing holds the page still.
	const scroll: ListScrollWrites = scrollOwner
		? {
				beginRound: scrollOwner.beginRound,
				roundOpen: scrollOwner.roundOpen,
				measureSoon: scrollOwner.measureSoon,
				scrollToMount: scrollOwner.scrollToMount
			}
		: {
				beginRound: () => {},
				roundOpen: () => false,
				measureSoon: measureAfterRender,
				scrollToMount: () => {}
			};

	const windowing = createListWindowing({
		oracle,
		getChildren: opts.getChildren,
		getChildIds: opts.getChildIds,
		getListEl: opts.getListEl,
		getPort: () => getPort?.() ?? null,
		scroll,
		getFocusPath: () => getFocusPath?.() ?? null,
		getWidthVersion: () => getWidthVersion?.() ?? 0,
		getViewportHeightVersion: () => getViewportHeightVersion?.() ?? 0,
		getParentPath: opts.getParentPath,
		isCollapsed: opts.isCollapsed,
		follow: 'follow' in opts ? opts.follow : undefined,
		getBytes: 'getBytes' in opts ? opts.getBytes : undefined,
		// Wide enough that a fast scroll rarely outruns the window recompute and paints an empty
		// spacer (VR-8), narrow enough to keep the count of mounted blocks low.
		overscan: 6,
		pinExtensionCap: 100,
		activateAbovePx: 4000,
		deactivateBelowPx: 3000
	});
	if (listTree) onDestroy(listTree.add(windowing.level));

	// A child that isn't this list's own would write a slot that indexes something else.
	setContext(CHILD_MEASURE_KEY, {
		register(path, id, readHeight) {
			const listPath = opts.getParentPath();
			if (!isOwnChild(path, listPath)) {
				assertInvariant('measures-in-own-list', () => foreignMeasureViolation(path, listPath));
				return () => {};
			}
			return windowing.registerChild(id, { index: path[path.length - 1], readHeight });
		},
		measureNow: windowing.measureChildNow,
		measureOnResize: windowing.measureChildOnResize,
		watchSize: scrollOwner
			? scrollOwner.watchSize
			: (el, onHeight) => observeResize(el, () => onHeight(laidOutBox(el).height))
	} satisfies ChildMeasureChannel);

	return windowing;
}

/** Whether `childPath` names a direct child of the list at `listPath`. */
function isOwnChild(childPath: readonly number[], listPath: readonly number[]): boolean {
	return childPath.length === listPath.length + 1 && listPath.every((at, i) => childPath[i] === at);
}
