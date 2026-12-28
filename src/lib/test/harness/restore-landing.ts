// A caret landing over a parsed document for restore tests: every block mounts when the descent
// asks, and each mounted path is recorded. `mounted: false` answers no element, so a placement
// finds nothing to put the caret in.

import { fixtureReading } from './fixture-grammar';
import type { BlockComponent } from '#lib/block-component.js';
import type { Document } from '#lib/core/nodes.js';
import { createCaretMemory, type CaretMemory } from '#lib/caret/caret-memory.js';
import type { ChildList } from '#lib/block-lists/child-list.js';
import { refSlotsOver } from '#lib/block-lists/child-refs.js';
import { createCaretLanding } from '#lib/selection/caret-landing.js';
import type { RestoreTarget } from '#lib/selection/native-bridge.js';
import type { SelectionState } from '#lib/selection/selection-state.svelte.js';
import { stubBlockComponent } from '#lib/testing/headless-actions.js';
import { nodeAt } from '#lib/tree-operations/node-primitives.js';
import { testCaretWriter } from '#lib/test/harness/caret-writer.js';
import { unmountedRangeInput } from '#lib/test/harness/held-range-input.js';

/** What `applySelectionToDom` writes into, with a caret at each endpoint's own cell. */
export function restoreTarget(
	selectionState: SelectionState,
	getBlockElByPath: (path: number[]) => HTMLElement | null
): RestoreTarget {
	return {
		caretWriter: testCaretWriter,
		selectionState,
		getBlockElByPath,
		caretAt: (point) => selectionState.cellLandingFor(point),
		heldRangeInput: unmountedRangeInput,
		landCaret: () => false
	};
}

export function restoreLandingOver(
	doc: Document,
	selectionState: SelectionState,
	{
		mounted = true,
		caretMemory = createCaretMemory() as CaretMemory,
		getBlockElByPath = (path: number[]): HTMLElement | null => (mounted ? textSurface(path) : null)
	}: {
		mounted?: boolean;
		caretMemory?: CaretMemory;
		getBlockElByPath?: (path: number[]) => HTMLElement | null;
	} = {}
) {
	const revealed: number[][] = [];
	const listAt = (path: number[]): ChildList => {
		const refs: (BlockComponent | undefined)[] = [];
		return {
			count: () => nodeAt(doc, path)?.children?.length ?? 0,
			refs: refSlotsOver(refs),
			windowing: {
				async revealChild(index) {
					const at = [...path, index];
					revealed.push(at);
					refs[index] = stubBlockComponent({ childList: () => listAt(at) });
				},
				isInWindow: (index) => refs[index] !== undefined
			}
		};
	};
	const landing = createCaretLanding({
		caretWriter: testCaretWriter,
		getDoc: () => doc,
		root: listAt([]),
		selectionState,
		caretMemory,
		getBlockElByPath,
		getBlockBoxByPath: getBlockElByPath,
		getEditorRoot: () => null,
		focusInText: () => true,
		heldRangeInput: unmountedRangeInput,
		scroll: null,
		reading: fixtureReading()
	});
	return { landing, revealed, caretMemory };
}

const surfaces = new Map<string, HTMLElement>();

/** A mounted block's text surface: one editable per path in the page, where a restored caret can
 *  sit and take focus. */
function textSurface(path: number[]): HTMLElement {
	const key = path.join('.');
	const known = surfaces.get(key);
	if (known?.isConnected) return known;
	const el = document.createElement('div');
	el.setAttribute('contenteditable', 'true');
	document.body.append(el);
	surfaces.set(key, el);
	return el;
}
