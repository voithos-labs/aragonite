/**
 * Where a prose block or a table cell decides a key aimed at an inline construct or the container's
 * marker, by a declared policy rather than native editing, which would corrupt the bytes those
 * constructs stand for (G4.12); every collapsed Backspace or Delete, at `beforeinput` and a chord's
 * keydown; and which widget a typed insert meets (`typing`).
 */

import type { ContentWrite } from '../../../action-contracts';
import type { NodeView } from '../../../core/node-views';
import type { InlineNode } from '../../../core/nodes';
import type { InlineWidgetEditingPolicy } from '../../../core/inline/inline-widgets';
import { resolvedInlineContent } from '../../../core/inline/inline-cache';
import { widgetSourceRange } from '../../../core/inline/widget-shell';
import { getContentRange, structuralSuffix } from '../../../core/inline';
import { getInlineWidgetEditing } from '../../../core/inline/inline-widgets';
import { isBlankText, trimTrailingLineEnding } from '../../../core/lines';
import { type RawOffset } from '../../../core/coordinate-spaces';
import { keptBlockText, hidesBlockPrefix, type EditedBlock } from '../../../browser/block-text';
import { reachableRawBounds, visibleWalkText } from '../../../browser/offsets';
import { markerPrefixOf, hidingScreenOf } from '../../../browser/painted';
import type { CaretWriter } from '../../../browser/caret-writer';
import {
	deleteExtent,
	unitContextAt,
	type DeleteAnswer,
	type DeleteContext,
	type DeleteSpan
} from '../../../caret/delete-extent';
import type { DeleteDirection, DeleteIntent } from '../../../browser/input';
import { titleDeleteFloor } from '../../../schema/reserved-chrome';
import { recordIslandKeyScan } from '../../../perf/instruments';
import { hasModifier, isBareKey } from './click-snap-guard';
import { typesCharacter } from '../../../schema/keybindings';
import { caretIsInTextContent, readNativeSelection } from '../../../browser/selection-read';
import { createMarkerCompletion } from './marker-completion';
import { resolveEdgeDeletion, type EdgeDeletion } from './construct-edge-delete';

import { widgetAtCursor, widgetsIn, type WidgetAtCursor } from './widget-adjacency';
import type { CaretUnitSource } from '../../../caret/caret-motion';
import type { Reading } from '../../../schema/reading';
import type { StoredAs } from '../../../schema/stored-as';
import {
	deleteSpanWrite,
	drawnRangeWrite,
	withOwnEnding,
	type TextWrite
} from '../editable/surface-write';
import type { EnclosedEdge } from './enclosed-edge';
import type { TypedInsertWrites } from '../editable/typed-insert';

/** The part of the inline-widget editing policy the built-in widget rules reuse, in the same
 *  terms but without widening the public API. */
export type EdgePolicy = Pick<InlineWidgetEditingPolicy, 'onEdge' | 'deleteGranularity'>;

const REPLACE_ISLAND_POLICY: EdgePolicy = {
	onEdge: 'step-over',
	deleteGranularity: 'select-then-delete'
};
const WIDGET_ISLAND_POLICY: EdgePolicy = { onEdge: 'step-over' };

interface IslandSpan {
	start: number;
	end: number;
	el: HTMLElement;
}

/** Reactive state arrives as getters, so a captured value can't go stale under
 *  re-render. */
export interface EdgePolicyDispatchDeps {
	get node(): NodeView;
	get index(): number;
	/** The nearest ancestor container, or null at the document root. A key at the content start
	 *  resolves against its declaration. */
	get containerParent(): NodeView | null;
	/** How the editor reads its bytes, the grammar the render path drew widgets with included. */
	get reading(): Reading;
	getEl: () => HTMLElement | null;
	/** Where this block's bytes are stored, read when a rewrite asks, so a cut reads its candidate
	 *  back as it will be kept: a cell's text as text, a list item's behind its marker. */
	storedAs: () => StoredAs;
	/** Whether this block carries any decoration widgets. It reads the same source the render
	 *  drew from, so a false cannot disagree with the DOM and safely skips the scan. */
	hasIslands: () => boolean;
	/** Anchor/focus raw-content offsets of the live selection, or null when collapsed. */
	getRawSelection: () => { start: RawOffset; end: RawOffset } | null;
	/** The block's one write to its own text, which anchors undo and puts the caret back. */
	writeText: (write: TextWrite) => ContentWrite;
	/** Write the space that finishes the container's marker in front of this block, as one write
	 *  of the container's own line. */
	completeMarker: () => void;
	setSnapTarget: (offset: number | null) => void;
	/** A widget's source is showing: the CST still calls it atomic, but the DOM holds editable
	 *  text, so the widget branch does nothing and lets native editing run. */
	isRevealing: () => boolean;
	/** Enter the widget, either by showing its source or by selecting it. This dispatch decides
	 *  which widget a key is aimed at; the callback decides what entering it means. */
	enterWidget: (
		widget: { start: number; end: number; kind: InlineNode['kind'] },
		fromTrailingEdge: boolean
	) => void;
	/** Replace the edge policy for a widget this block draws on its own terms, where the kind's
	 *  registered policy names a gesture the block cannot show. `undefined` keeps the registered one. */
	widgetEdgePolicy?: (widget: {
		start: number;
		end: number;
		kind: InlineNode['kind'];
	}) => EdgePolicy | undefined;
	/** Reading mode: the decoration-widget and marker-prefix branches do nothing at all, and the
	 *  widget branch writes nothing, though it still selects. */
	isReading: () => boolean;
	/** The editor's caret writer, which selects a decoration widget whole. */
	caretWriter: CaretWriter;
	/** What a delete does at the edge of a construct that encloses text. */
	enclosedEdge: Pick<EnclosedEdge, 'deleteEmpty' | 'keepingSide'>;
}

export interface EdgePolicyDispatch {
	/** A plain edge key against a caret-adjacent construct. Returns whether the event
	 *  was consumed; a false return leaves the key to the shared keymap below. */
	handleKeydown(e: KeyboardEvent, caretOffset: RawOffset | null): boolean;
	/** The order `handleKeydown` walks, ids and reasons only. The order is what the rule fixes
	 *  (G4.12), so it is readable here rather than something a test has to re-derive. */
	readonly arms: readonly { id: string; reason: string }[];
	/** The widgets and replace decorations a horizontal arrow crosses whole, for the shared
	 *  keydown, which decides that step before any arm here runs. */
	readonly inlineUnits: CaretUnitSource;
	/** The block's half of the typed-insert decision (`editable/typed-insert.ts`): which widgets
	 *  face the caret, and the write. A widget selected whole is the widget interaction's. */
	readonly typing: TypedInsertWrites;
	/** A collapsed delete that reached `beforeinput`, by the rules the keys above follow, then the
	 *  delete rule; declined while a shown source holds bytes the tree hasn't seen. */
	deleteAtCaret(caret: number, intent: DeleteIntent): DeleteAnswer;
	/** Takes or enters what a delete of any unit facing `direction` meets at `caret`: a widget by
	 *  its policy, or, outside reading mode, a replace decoration, selected whole. True when it did. */
	deleteBeside(caret: number, direction: DeleteDirection): boolean;
	/** What the delete and the caret keys read at `caret` (`caret/caret-motion.ts`); null while a
	 *  shown source holds bytes the tree hasn't seen. */
	unitContext(caret: number): DeleteContext | null;
}

/** One family of gestures, listed in the order the families outrank each other. A family is not a
 *  per-construct policy row; `policy-arm-census.test.ts` checks that split. */
interface DispatchArm {
	id: string;
	reason: string;
	/** A cut ends the dispatch as unhandled when it fires, leaving the key to the keymap below;
	 *  every other entry consumes the event. */
	cut?: boolean;
	claims: (e: KeyboardEvent, caretOffset: RawOffset | null) => boolean;
}

export function createEdgePolicyDispatch(deps: EdgePolicyDispatchDeps): EdgePolicyDispatch {
	const markerCompletion = createMarkerCompletion();
	const arms: readonly DispatchArm[] = [
		{
			id: 'delete-beside',
			reason:
				'a plain delete facing a widget or a decoration answers by its policy before any byte rule; in reading mode it only enters a widget',
			claims: handleDeleteBeside
		},
		{
			id: 'cst-widget',
			reason: 'a key aimed at an atomic construct is the widget branch’s before any byte rule',
			claims: handleCstWidget
		},
		{
			id: 'reading-mode',
			reason:
				'inline widgets and the container’s marker prefix are destructive-only view guards, so reading skips every branch below; the widget branch above still selects, committing nothing',
			cut: true,
			claims: () => deps.isReading()
		},
		{
			id: 'decoration-island',
			reason: 'a view-only range with no on-screen bytes of its own to eat',
			claims: handleIsland
		},
		{
			id: 'ambient-marker',
			reason:
				'a selection into the ambient span blocks native delete silently, with no beforeinput',
			claims: handleAmbient
		},
		{
			id: 'marker-completion',
			reason: 'the container re-emits this space itself, so writing it here would double it',
			claims: handleMarkerCompletion
		}
	];

	function handleKeydown(e: KeyboardEvent, caretOffset: RawOffset | null): boolean {
		for (const arm of arms) {
			if (arm.claims(e, caretOffset)) return arm.cut !== true;
		}
		return false;
	}

	/** The kind's registered policy, unless this block draws the widget on its own terms. */
	function widgetPolicy(widget: InlineNode | WidgetAtCursor): EdgePolicy | undefined {
		return (
			deps.widgetEdgePolicy?.(widget) ?? getInlineWidgetEditing(widget.kind, deps.reading.grammar)
		);
	}

	function inlinesOf(node: NodeView): InlineNode[] {
		return resolvedInlineContent(node, deps.reading);
	}

	function display(): string {
		return trimTrailingLineEnding(deps.node.raw);
	}

	/** One rewrite of the displayed text a key makes, one CST commit, its bytes already where the
	 *  key put them. */
	function writeDisplay(text: string, caretAfter: number, source: string): void {
		void deps.writeText({
			text,
			caretAfter,
			intent: 'typed',
			history: 'join-typing',
			mode: 'authored',
			source,
			inPlace: true
		});
	}

	/** `span` replaced by `insert` as a selection of it would be. A word or line delete differs in two
	 *  ways: it never unwraps a broken `:::` opening row, and never takes a construct with its text. */
	function rangeEdit(
		span: DeleteSpan,
		insert: string,
		unit: DeleteIntent['unit'] = 'character'
	): Pick<TextWrite, 'text' | 'caretAfter'> {
		const store = deps.storedAs();
		return unit === 'character'
			? drawnRangeWrite(deps.node, span, insert, store)
			: deleteSpanWrite(deps.node, span, store);
	}

	function editDisplay(start: number, end: number, insert: string, source = 'island'): void {
		void deps.writeText({
			...rangeEdit({ start, end }, insert),
			intent: 'typed',
			history: 'join-typing',
			mode: 'authored',
			source
		});
	}

	/** The selected range, or null at a plain caret; every branch reads it here. Empty when both ends
	 *  clamp into the marker prefix, so a branch that writes bytes checks `end > start` first. */
	function heldRange(): { start: number; end: number } | null {
		return deps.getRawSelection();
	}

	// ── The shared helpers the branches below use ────────────────────────────

	/** What the construct-edge rule (live-mode.md § 4.4) does with a destructive key here, or null
	 *  where the block draws its markers and the byte beside the caret is one the user can see. */
	function edgeDeletionAt(
		el: HTMLElement,
		caret: number,
		direction: DeleteDirection
	): EdgeDeletion | null {
		const screen = hidingScreenOf(el);
		if (!screen) return null;
		return resolveEdgeDeletion({
			display: display(),
			asWritten: (text) => withOwnEnding(deps.node, text),
			content: getContentRange(deps.node),
			caret,
			direction,
			screen,
			inlines: inlinesOf(deps.node),
			store: deps.storedAs()
		});
	}

	/** A keypress with no safe rewrite writes nothing: the browser's version would show the
	 *  delimiters the rule was hiding. */
	function applyEdgeDeletion(deletion: EdgeDeletion): void {
		if ('swallow' in deletion) return;
		writeDisplay(deletion.raw, deletion.caret, 'construct-delete');
	}

	/** A typed byte the block writes itself: over a range through the join rules, at a caret as an
	 *  insertion the write places like any other. */
	function writeTypedByte(caretOffset: number, typed: string, source: string): void {
		const range = heldRange();
		if (range && range.end > range.start) editDisplay(range.start, range.end, typed, source);
		else editDisplay(caretOffset, caretOffset, typed, source);
	}

	// ── CST inline widget ────────────────────────────────────────────────────

	function handleCstWidget(e: KeyboardEvent, caretOffset: RawOffset | null): boolean {
		if (deps.isRevealing()) return false;
		if (caretOffset === null) return false;
		const arrow = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
		if (!arrow && !typesCharacter(e)) return false;
		const node = deps.node;
		// ArrowRight enters the widget after the caret, every other key the one before, so a caret
		// between two adjacent widgets enters the one the key is aimed at.
		const direction = e.key === 'ArrowRight' ? 'forward' : 'backward';
		const widgetAt = widgetAtCursor(caretOffset, widgetsIn(node, deps.reading), direction);
		if (!widgetAt) return false;
		// Past the early return: every keystroke in every prose block reaches the line above, so
		// the work below stays off that path.
		const range = heldRange();

		// A modifier makes an arrow a word or line step, and a selected range is an edit of that
		// range, not an entry into a construct.
		const plainArrow = isBareKey(e) && !range;
		const enterFromRight = plainArrow && widgetAt.atRight && e.key === 'ArrowLeft';
		const enterFromLeft = plainArrow && !widgetAt.atRight && e.key === 'ArrowRight';
		if (enterFromRight || enterFromLeft) {
			e.preventDefault();
			takeOrEnterWidget(widgetAt, false);
			return true;
		}
		// A key over a range that opens at the widget replaces the range through the join rules; a
		// key at a caret beside it is the typed-insert decision's.
		const el = deps.getEl();
		if (range && el && !caretIsInTextContent(el) && typesCharacter(e) && !deps.isReading()) {
			e.preventDefault();
			deps.setSnapTarget(null);
			writeTypedByte(caretOffset, e.key, 'widget');
			return true;
		}
		return false;
	}

	/** A key aimed at the widget beside the caret: a delete takes an atomic one whole, and any other
	 *  key or kind enters it (`onEdge: 'select'`, or the source a kind shows instead). */
	function takeOrEnterWidget(widget: WidgetAtCursor, destructive: boolean): void {
		deps.setSnapTarget(null);
		if (destructive && widgetPolicy(widget)?.deleteGranularity === 'atomic' && !deps.isReading()) {
			editDisplay(widget.start, widget.end, '', 'widget');
			return;
		}
		deps.enterWidget(widget, widget.atRight);
	}

	// ── Decoration widgets ───────────────────────────────────────────────────

	function islandsInDom(el: HTMLElement): IslandSpan[] {
		recordIslandKeyScan();
		const out: IslandSpan[] = [];
		for (const node of el.querySelectorAll<HTMLElement>('[data-decoration-island]')) {
			const span = widgetSourceRange(node);
			if (span) out.push({ ...span, el: node });
		}
		return out;
	}

	function islandPolicy(island: IslandSpan): EdgePolicy {
		return island.end > island.start ? REPLACE_ISLAND_POLICY : WIDGET_ISLAND_POLICY;
	}

	function selectIslandWhole(el: HTMLElement): void {
		const range = document.createRange();
		range.selectNode(el);
		deps.caretWriter.selectDomRange(range);
	}

	function handleIsland(e: KeyboardEvent, caretOffset: RawOffset | null): boolean {
		// A collapsed delete is the `delete-beside` arm's; this one takes a held range's delete.
		const isDestructive = !hasModifier(e) && (e.key === 'Backspace' || e.key === 'Delete');
		// A key typed at a caret beside a decoration is the typed-insert decision's, not this arm's.
		const isTyping = typesCharacter(e) && heldRange() !== null;
		if (!isDestructive && !isTyping) return false;

		// Blocks with no decoration widgets, the common case, skip the per-keystroke DOM scan.
		if (!deps.hasIslands()) return false;

		const el = deps.getEl();
		if (!el) return false;
		const islands = islandsInDom(el);
		if (islands.length === 0) return false;

		// Second keypress: the browser selection already wraps a replace widget, so delete its
		// whole hidden range through the CST as one undo entry.
		if (isDestructive) {
			const selection = heldRange();
			if (!selection) return false;
			const selected = islands.find(
				(i) =>
					islandPolicy(i).deleteGranularity === 'select-then-delete' &&
					i.start === selection.start &&
					i.end === selection.end
			);
			if (!selected) return false;
			e.preventDefault();
			editDisplay(selected.start, selected.end, '');
			return true;
		}

		if (caretOffset !== null && !caretIsInTextContent(el)) {
			e.preventDefault();
			writeTypedByte(caretOffset, e.key, 'island');
			return true;
		}
		return false;
	}

	/** The decorations a delete at a caret here can face: none in reading mode, which writes nothing
	 *  and selects no decoration, or in a block without any. */
	function facedIslands(el: HTMLElement): readonly IslandSpan[] {
		return deps.isReading() || !deps.hasIslands() ? [] : islandsInDom(el);
	}

	/** The widget or replace decoration a delete facing `direction` meets at `caret`, the widget
	 *  first; null with neither. */
	function facedBy(
		caret: number,
		direction: DeleteDirection,
		islands: readonly IslandSpan[]
	): { widget: WidgetAtCursor } | { island: IslandSpan } | null {
		const backward = direction === 'backward';
		const widget = widgetAtCursor(caret, widgetsIn(deps.node, deps.reading), direction);
		if (widget && widget.atRight === backward) return { widget };
		const island = islands.find(
			(i) =>
				islandPolicy(i).deleteGranularity === 'select-then-delete' &&
				(backward ? i.end === caret : i.start === caret)
		);
		return island ? { island } : null;
	}

	function takeFaced(faced: { widget: WidgetAtCursor } | { island: IslandSpan }): void {
		if ('widget' in faced) takeOrEnterWidget(faced.widget, true);
		else selectIslandWhole(faced.island.el);
	}

	const deletesEmpty = (caret: number, { unit, direction }: DeleteIntent): boolean =>
		unit === 'character' && deps.enclosedEdge.deleteEmpty(caret, direction);

	function deleteBeside(caret: number, direction: DeleteDirection): boolean {
		const el = deps.getEl();
		if (!el || deps.isRevealing()) return false;
		const faced = facedBy(caret, direction, facedIslands(el));
		if (faced) takeFaced(faced);
		return faced !== null;
	}

	/** A one-character delete at a widget decoration, which stands for no bytes, takes what is
	 *  beside it, as if the decoration were not there; false at the block's edge. */
	function deletePastIsland(el: HTMLElement, caret: number, intent: DeleteIntent): boolean {
		const reachable = reachableRawBounds(el);
		if (facesEdge(reachable, caret, intent.direction)) return false;
		// This branch outranks the construct-edge rule beside a hidden run, so it asks that rule.
		if (!hiddenRunDelete(el, caret, intent)) void deleteSpan(el, caret, intent, reachable);
		return true;
	}

	/** A plain collapsed delete: what it faces beside the caret, else the byte past a widget
	 *  decoration at the caret, which the browser's own delete would not take. */
	function handleDeleteBeside(e: KeyboardEvent, caretOffset: RawOffset | null): boolean {
		if (caretOffset === null || !isBareKey(e)) return false;
		if (e.key !== 'Backspace' && e.key !== 'Delete') return false;
		const el = deps.getEl();
		if (!el || deps.isRevealing()) return false;
		const intent = keyIntent(e);
		if (!deps.isReading() && !heldRange() && deletesEmpty(caretOffset, intent)) {
			e.preventDefault();
			return true;
		}
		const islands = facedIslands(el);
		const faced = facedBy(caretOffset, intent.direction, islands);
		const pastIsland = islands.some((i) => i.start === i.end && i.start === caretOffset);
		// Read last, off the common path: a range is an edit of the range, not of what is beside it.
		if ((!faced && !pastIsland) || heldRange()) return false;
		if (faced) takeFaced(faced);
		else if (!deletePastIsland(el, caretOffset, intent)) return false;
		e.preventDefault();
		return true;
	}

	// ── Spans an arrow crosses whole ─────────────────────────────────────────

	/** Whether `offset` sits against or inside `span` on the side `direction` names; a zero-width
	 *  span holds no offset, since the caret crosses onto the real byte beside it. */
	function sideHolds(span: { start: number; end: number }, offset: number, forward: boolean) {
		return forward
			? span.start <= offset && offset < span.end
			: span.start < offset && offset <= span.end;
	}

	const inlineUnits: CaretUnitSource = {
		beside(offset, direction, extending) {
			// A shown source is editable text again, which the browser's arrows walk.
			if (deps.isRevealing()) return null;
			const forward = direction === 'forward';
			for (const widget of widgetsIn(deps.node, deps.reading)) {
				if (!sideHolds(widget, offset, forward)) continue;
				// A plain arrow enters a widget that selects or shows its source, in the arm below.
				const crosses = extending || widgetPolicy(widget)?.onEdge === 'step-over';
				return crosses ? { start: widget.start, end: widget.end } : null;
			}
			if (!deps.hasIslands()) return null;
			const el = deps.getEl();
			const island = el && islandsInDom(el).find((i) => sideHolds(i, offset, forward));
			return island ? { start: island.start, end: island.end } : null;
		},
		crossed: () => deps.setSnapTarget(null)
	};

	// ── Container marker prefix overlap ────────────────────────────────────────

	// A selection reaching into the contenteditable="false" marker prefix blocks the browser's
	// Backspace and Delete silently, with no beforeinput, so delete through the CST instead.
	function handleAmbient(e: KeyboardEvent): boolean {
		if (e.key !== 'Backspace' && e.key !== 'Delete') return false;
		const range = heldRange();
		if (!range) return false;
		const el = deps.getEl();
		if (!el) return false;
		const ambient = markerPrefixOf(el);
		const live = readNativeSelection();
		const touchesAmbient =
			!!ambient &&
			!!live &&
			(ambient.contains(live.anchor.node) || ambient.contains(live.focus.node));
		if (!touchesAmbient) return false;
		e.preventDefault();
		// A selection holding only the marker prefix covers no content byte, so there is nothing
		// to delete and the press is consumed with no commit.
		if (range.end > range.start) {
			// Handled at keydown, so this branch asks the join rules itself, or a literal splice would
			// print the delimiter runs the cut stranded (`docs/design/live-mode.md` § 4.5).
			editDisplay(range.start, range.end, '', 'ambient-delete');
		}
		return true;
	}

	// ── Collapsed deletes ──────────────────────────────────────────────────────

	/** The construct-edge rule's answer beside a hidden run, written; false where it has none. */
	function hiddenRunDelete(el: HTMLElement, caret: number, intent: DeleteIntent): boolean {
		if (intent.unit !== 'character') return false;
		const deletion = edgeDeletionAt(el, caret, intent.direction);
		if (!deletion) return false;
		deps.setSnapTarget(null);
		applyEdgeDeletion(deletion);
		return true;
	}

	/** Whether `caret` is the first or last offset the caret can sit at, on the side `direction`
	 *  faces; `reachable` null is a block that draws its markers, every offset reachable. */
	function facesEdge(
		reachable: DeleteSpan | null,
		caret: number,
		direction: DeleteDirection
	): boolean {
		const bounds = reachable ?? { start: 0, end: display().length };
		return direction === 'backward' ? caret <= bounds.start : caret >= bounds.end;
	}

	function deleteAtCaret(caret: number, intent: DeleteIntent): DeleteAnswer {
		const remove = () => deleteFrom(caret, intent);
		return intent.direction === 'forward' ? deps.enclosedEdge.keepingSide(caret, remove) : remove();
	}

	function deleteFrom(caret: number, intent: DeleteIntent): DeleteAnswer {
		if (deleteBeside(caret, intent.direction)) return 'taken';
		if (!deps.isRevealing() && deletesEmpty(caret, intent)) return 'taken';
		const el = deps.getEl();
		if (!el || deps.isRevealing()) return 'declined';
		// At the first or last offset the caret can sit at the delete is the block's merge, never
		// the first visible character past a hidden run.
		const reachable = reachableRawBounds(el);
		if (facesEdge(reachable, caret, intent.direction)) return 'at-edge';
		if (hiddenRunDelete(el, caret, intent)) return 'taken';
		return deleteSpan(el, caret, intent, reachable) ? 'taken' : 'at-edge';
	}

	/** The delete rule's span through the in-leaf range replace, a word read as the screen shows it;
	 *  a cut leaving a heading only hidden markers empties it. False with nothing to take. */
	function deleteSpan(
		el: HTMLElement,
		caret: number,
		intent: DeleteIntent,
		reachable: DeleteSpan | null
	): boolean {
		const text = display();
		const extent = deleteExtent(intent, contextAt(el, caret, reachable));
		if (!extent) return false;
		const floor = wideBackward(intent) && live() ? titleFloor(caret) : null;
		// A word or line delete in a title stops at its start; with nothing left the key takes nothing.
		if (floor !== null && caret <= floor && extent.start < floor) return true;
		const span = floor !== null && extent.start < floor ? { ...extent, start: floor } : extent;
		deps.setSnapTarget(null);
		const written = rangeEdit(span, '', intent.unit);
		const kept = keptBlockText(editedBlock(el, text, span, written.text));
		if (kept !== written.text) writeDisplay(kept, 0, 'delete');
		else
			void deps.writeText({
				...written,
				intent: 'typed',
				history: 'join-typing',
				mode: 'authored',
				source: 'delete',
				// A line delete removes a stretch as a selection would, so the bytes it took are the
				// removal a broken opener reads.
				...(intent.unit === 'character' || intent.unit === 'word' ? {} : { removes: span })
			});
		return true;
	}

	const live = () => deps.reading.mode() === 'live';
	const titleFloor = (caret: number) =>
		titleDeleteFloor(deps.containerParent, deps.index, deps.node, caret);

	/** What the delete rule and the motion rule read at `caret`: the text as the key's write sees
	 *  it, the offsets a caret reaches, the visual line's edges and the text as the screen shows it. */
	function contextAt(el: HTMLElement, caret: number, reachable: DeleteSpan | null): DeleteContext {
		return unitContextAt({
			el,
			text: display(),
			caret,
			bounds: reachable,
			lineRead: deps.caretWriter,
			visible: () => visibleWalkText(el)
		});
	}

	function unitContext(caret: number): DeleteContext | null {
		const el = deps.getEl();
		return el && !deps.isRevealing() ? contextAt(el, caret, reachableRawBounds(el)) : null;
	}

	/** The block as `keptBlockText` reads it once `span` is cut from `text`, the parts the input
	 *  read-back takes from the DOM. */
	function editedBlock(
		el: HTMLElement,
		text: string,
		span: DeleteSpan,
		after: string
	): EditedBlock {
		const range = getContentRange(deps.node);
		const hidesPrefix = range.start > 0 && hidesBlockPrefix(el);
		const from = hidesPrefix ? range.start : 0;
		const to = text.length - structuralSuffix(deps.node).length;
		const clip = (at: number) => Math.min(Math.max(at, from), to);
		const content = text.slice(from, clip(span.start)) + text.slice(clip(span.end), to);
		return { text: after, content, hidesPrefix, wasBlank: isBlankText(text.slice(from, to)) };
	}

	// ── Container marker completion ────────────────────────────────────────────

	/** A bare space at a child's content start, while its container's marker lacks its space, is
	 *  the marker's, once: written into the container's line, or left for an empty line's text. */
	function handleMarkerCompletion(e: KeyboardEvent, caretOffset: RawOffset | null): boolean {
		const bareSpace = e.key === ' ' && !e.shiftKey && !hasModifier(e);
		if (!bareSpace || caretOffset === null || heldRange()) return false;
		const { node, containerParent, index } = deps;
		const claim = markerCompletion.claimSpace(node, containerParent, index, caretOffset);
		if (claim === null) return false;
		e.preventDefault();
		if (claim === 'bare-marker') deps.completeMarker();
		return true;
	}

	// ── Typing at a caret beside a widget ──────────────────────────────────────

	const typing: EdgePolicyDispatch['typing'] = {
		widgetBeside(caret) {
			if (deps.isRevealing() || deps.isReading()) return false;
			if (widgetAtCursor(caret, widgetsIn(deps.node, deps.reading)) !== null) return true;
			const el = deps.getEl();
			if (!el || !deps.hasIslands()) return false;
			return islandsInDom(el).some((island) => island.start === caret || island.end === caret);
		},
		widgetClosesAt(caret) {
			if (deps.isRevealing() || deps.isReading()) return false;
			const end = getContentRange(deps.node).end;
			return widgetsIn(deps.node, deps.reading).some((w) => w.start === caret && w.end === end);
		},
		typeAt(caret, text) {
			deps.setSnapTarget(null);
			writeTypedByte(caret, text, 'typed-insert');
		}
	};

	function keyIntent(e: KeyboardEvent): DeleteIntent {
		return { unit: 'character', direction: e.key === 'Backspace' ? 'backward' : 'forward' };
	}

	return { handleKeydown, arms, inlineUnits, typing, deleteAtCaret, deleteBeside, unitContext };
}

/** A delete wider than a character that reaches back toward the line's start. */
function wideBackward(intent: DeleteIntent): boolean {
	return intent.unit !== 'character' && intent.direction === 'backward';
}
