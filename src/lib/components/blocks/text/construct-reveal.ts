/**
 * What shows an inline construct's markers in preview-inline mode: they stay hidden by CSS until
 * the caret enters the construct's `[start, end]`, bounds included, and then the whole enclosing
 * chain shows. Showing them only toggles a class on `data-construct-*` spans, so the DOM text
 * never changes and raw offsets survive it (the preview-inline-affinity e2e requirement).
 */

import { rendered } from '../../../rendered';
import type { InlineNode } from '../../../core/nodes';
import type { NodeView } from '../../../core/node-views';
import { inlineDescendants } from '../../../core/inline';
import { resolvedInlineContent } from '../../../core/inline/inline-cache';
import { isRevealableInlineKind } from '../../../schema/inline-construct-policy';
import { CONSTRUCT_REVEAL_CLASS } from '../../../browser/painted';
import type { CaretWriter } from '../../../browser/caret-writer';
import { caretShownSelector } from '../../../core/inline/visibility';
import {
	isInteractionTraceEnabled,
	traceRevealOpen,
	traceRevealFold
} from '../../../debug/interaction-trace';
import type { Reading } from '../../../schema/reading';
import type { TextMoves } from '../../overlays/text-moves';

// ── Chain math (pure) ────────────────────────────────────────────────────────

/**
 * Every construct that can show its markers whose `[start, end]` contains `offset`, bounds
 * included, outermost first; at a boundary two siblings share, both are collected.
 */
export function constructChainAtOffset(nodes: InlineNode[], offset: number): InlineNode[] {
	// A child lies inside its parent's range, so a node that misses the offset prunes its subtree.
	const holds = (node: InlineNode): boolean => offset >= node.start && offset <= node.end;
	const chain: InlineNode[] = [];
	for (const node of inlineDescendants(nodes, holds)) {
		if (holds(node) && isRevealableInlineKind(node.kind)) chain.push(node);
	}
	return chain;
}

// ── Toggling the DOM classes ─────────────────────────────────────────────────

interface ChainEntry {
	kind: InlineNode['kind'];
	start: number;
	end: number;
}

export interface ConstructRevealDeps {
	get node(): NodeView;
	get reading(): Reading;
	getEl: () => HTMLElement | null;
	/** The caret's raw offset in the block, null with none there to show markers for. */
	caretFocus: () => number | null;
	/** A range the editor holds freezes what is shown, so a drag anchored in visible marker text
	 *  keeps its layout. */
	ownsRange: () => boolean;
	/** Told whenever a marker shows or hides, since that moves the text after it. */
	textMoves: Pick<TextMoves, 'movedWithin'>;
	/** Writes the caret again when a marker beside it shows or hides, so the browser's next key
	 *  edits against the markers as drawn. */
	caretWriter: Pick<CaretWriter, 'rewriteCaret'>;
}

export interface ConstructReveal {
	/** Work out the caret's chain again and set the marker classes to match. Pass `force`
	 *  after a rebuild: new spans carry no class even when the chain is unchanged. */
	update(force?: boolean): void;
	/** Show (never hide) the caret's chain plus `delta`'s on keydown: fast arrow keys outrun the
	 *  `selectionchange` update and would step against markers still hidden. */
	prepareStep(delta: -1 | 0 | 1): void;
	/** Keydown wiring for `prepareStep`, holding the key names so the component carries no
	 *  destructive-key literals for the interceptor scan to flag (G4.12). Consumes no event. */
	prepareForKeydown(e: KeyboardEvent): void;
}

export function createConstructReveal(deps: ConstructRevealDeps): ConstructReveal {
	// Span refs go stale on rebuild: removing a class from a detached span is a harmless
	// no-op, and `force` re-resolves against the fresh DOM.
	let appliedChain: ChainEntry[] = [];
	let appliedSpans: Element[] = [];
	let appliedKey = '';
	let foldRecheckQueued = false;

	function chainKey(chain: ChainEntry[]): string {
		return chain.map((n) => `${n.start}:${n.end}`).join(',');
	}

	/** Caret raw offset while the mode is on and the caret sits in this block. */
	function caretOffset(): number | null {
		const el = deps.getEl();
		const shown = caretShownSelector(deps.reading.mode());
		// Asked on every key and render, so a block with nothing to show never reads the selection;
		// a window that lost focus keeps its selection, but nobody is editing there any more.
		if (!el || shown === null || !el.querySelector(shown) || !document.hasFocus()) return null;
		return deps.caretFocus();
	}

	function inlines(): InlineNode[] {
		return resolvedInlineContent(deps.node, deps.reading);
	}

	const toEntry = (n: InlineNode): ChainEntry => ({ kind: n.kind, start: n.start, end: n.end });

	/** The chain the current selection asks for; [] when nothing contains the caret. */
	function evaluateChain(): ChainEntry[] {
		const offset = caretOffset();
		if (offset === null) return [];
		return constructChainAtOffset(inlines(), offset).map(toEntry);
	}

	function traceTransitions(prev: ChainEntry[], next: ChainEntry[]): void {
		if (!isInteractionTraceEnabled()) return;
		const id = (n: ChainEntry) => `${n.kind}:${n.start}-${n.end}`;
		const prevIds = new Set(prev.map(id));
		const nextIds = new Set(next.map(id));
		for (const n of next) if (!prevIds.has(id(n))) traceRevealOpen('construct', id(n));
		for (const n of prev) if (!nextIds.has(id(n))) traceRevealFold('caret-exit', id(n));
	}

	function apply(chain: ChainEntry[], key: string): void {
		const el = deps.getEl();
		const next: Element[] = [];
		let changed = false;
		if (el) {
			for (const node of chain) {
				const spans = el.querySelectorAll(
					`[data-construct-start="${node.start}"][data-construct-end="${node.end}"]`
				);
				for (const span of spans) {
					changed ||= !span.classList.contains(CONSTRUCT_REVEAL_CLASS);
					span.classList.add(CONSTRUCT_REVEAL_CLASS);
					next.push(span);
				}
			}
		}
		for (const span of appliedSpans) {
			if (next.includes(span) || !span.classList.contains(CONSTRUCT_REVEAL_CLASS)) continue;
			span.classList.remove(CONSTRUCT_REVEAL_CLASS);
			changed = true;
		}
		if (changed && el) {
			deps.textMoves.movedWithin(el);
			deps.caretWriter.rewriteCaret(el);
		}
		traceTransitions(appliedChain, chain);
		appliedChain = chain;
		appliedSpans = next;
		appliedKey = key;
	}

	// Hiding everything has to survive a render: entering a cross-block selection clears the
	// browser selection before the cross-block flag is set, which briefly looks like no chain.
	function queueFoldRecheck(): void {
		if (foldRecheckQueued) return;
		foldRecheckQueued = true;
		void (async () => {
			try {
				await rendered();
			} finally {
				foldRecheckQueued = false;
			}
			if (deps.ownsRange()) return;
			const chain = evaluateChain();
			if (chain.length === 0 && appliedKey !== '') apply([], '');
		})();
	}

	function update(force = false): void {
		if (deps.ownsRange()) return;
		const chain = evaluateChain();
		const key = chainKey(chain);
		if (force) {
			apply(chain, key);
			return;
		}
		if (key === appliedKey) return;
		if (key === '') {
			queueFoldRecheck();
			return;
		}
		apply(chain, key);
	}

	function prepareStep(delta: -1 | 0 | 1): void {
		if (deps.ownsRange()) return;
		const offset = caretOffset();
		if (offset === null) return;
		const tree = inlines();
		const chain = constructChainAtOffset(tree, offset).map(toEntry);
		if (delta !== 0) {
			for (const n of constructChainAtOffset(tree, offset + delta)) {
				if (!chain.some((c) => c.start === n.start && c.end === n.end)) chain.push(toEntry(n));
			}
		}
		// `prepareStep` only shows markers; hiding them is the selection handler's job.
		if (chain.length === 0) return;
		const key = chainKey(chain);
		if (key === appliedKey) return;
		apply(chain, key);
	}

	function prepareForKeydown(e: KeyboardEvent): void {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		if (e.key === 'ArrowRight') prepareStep(1);
		else if (e.key === 'ArrowLeft') prepareStep(-1);
		else if (e.key === 'Backspace' || e.key === 'Delete') prepareStep(0);
	}

	return { update, prepareStep, prepareForKeydown };
}
