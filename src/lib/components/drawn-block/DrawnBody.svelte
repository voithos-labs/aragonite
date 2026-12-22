<!--
  A block a plugin draws: the editor makes the block's text element (`ctx.source`) or, for a block
  focused whole, its focus and keys, calls the plugin's `draw`, and keeps the drawing told through
  `update`. A throw in `draw` or `update` reaches BlockHost's error boundary.
-->
<script module lang="ts">
	import { devWarn } from '@voithos-labs/aragonite/dev-checks';
	import type { AnyBlockKind } from '../../core/nodes';
	import type { EditorServices } from '../../editor-keys';
	import type { Drawing } from '../../schema/drawing';
	import { warnIfForeignRuntime } from '../../foreign-runtime';

	// Outside the component: a block type's watch outlives every drawing that started it.
	function dependsReport(services: EditorServices, kind: AnyBlockKind) {
		return (error: unknown) => {
			warnIfForeignRuntime(error, `block ${kind}`);
			services.events.emit('error', { origin: 'render', error, context: { kind } });
		};
	}

	const unheard = new WeakSet<Drawing>();
	// Once per block type, and only with dev checks on, so the sentence stays out of production.
	function warnUnheard(drawing: Drawing, kind: AnyBlockKind): void {
		if (unheard.has(drawing)) return;
		unheard.add(drawing);
		devWarn(
			'depends-unheard',
			`block type '${kind}' declares depends, but its drawing has no update to hear it`
		);
	}
</script>

<script lang="ts">
	import { getAllContexts, getContext, mount, unmount, untrack } from 'svelte';
	import { rendered } from '../../rendered';
	import { on } from 'svelte/events';
	import { assertInvariant, devChecksOn } from '@voithos-labs/aragonite/dev-checks';
	import type { BlockComponent } from '../../block-component';
	import type { NodeView } from '../../core/node-views';
	import { makeBlock, DETACHED_READING, type KeyWatch } from '../../schema/doc-view';
	import { getPluginMetadata } from '../../core/nodes';
	import { nodeAt } from '../../tree-operations/node-primitives';
	import { modeOf } from '../../presentation-mode';
	import { pluginOfKind } from '../../schema/plugin-name';
	import {
		CARET_AT,
		CONTROLS_AT,
		type BoxDrawContext,
		type ContainerDrawContext,
		type Drawn,
		type TextDrawContext
	} from '../../schema/drawing';
	import { getContentRange } from '../../core/inline';
	import { caretOffsetAtPoint, viewportPointAt } from '../../browser/point';
	import {
		EDITOR_DOC_KEY,
		EDITOR_POLICIES_KEY,
		EDITOR_SERVICES_KEY,
		type EditorDoc,
		type EditorPolicies
	} from '../../editor-keys';
	import { VIEW_TEXT_ATTR, VIEW_TEXT_HOST_ATTR } from '../../caret/block-content-selector';
	import { editorXOf } from '../../caret/sticky-measure';
	import { checkDomViewContent } from '../../invariants/dom-view-content';
	import { createSourceLeaf } from '../blocks/editable/editable-leaf';
	import { bindLeafSurface } from './leaf-surface-binding.svelte';
	import { createDrawnBox } from './drawn-box.svelte';
	import { createContainerBlock } from '../../editor-actions/plugin/container';
	import type { MarkerHost } from '../../schema/container-block';
	import { followsKey } from '../blocks/marker-prefix';
	import { reservedChromeKindOf } from '../../schema/reserved-chrome';
	import { blockContentElAt } from '../../caret/block-el-lookup';
	import BlockList from '../BlockList.svelte';
	import { createRenderCache } from './render-cache';
	import { POINTER_GESTURE_ATTR } from '../../selection/pointer-gesture';
	import { watchStoppedPresses } from './stopped-press';

	let {
		drawing,
		node,
		index,
		myPath
	}: { drawing: Drawing; node: NodeView; index: number; myPath: number[] } = $props();

	// Read once: DrawnBlock keys this component on its drawing.
	const view = untrack(() => drawing);
	const editorDoc = getContext<EditorDoc>(EDITOR_DOC_KEY);
	const policies = getContext<EditorPolicies>(EDITOR_POLICIES_KEY);
	const services = getContext<EditorServices | undefined>(EDITOR_SERVICES_KEY);

	// The editor's own elements, made before `draw` runs so the plugin only places them. A server
	// render draws nothing, so it never reads them.
	const element = () =>
		typeof document === 'undefined'
			? (null as unknown as HTMLElement)
			: document.createElement('div');
	const source = element();
	const childBox = view.edit === 'container' ? element() : null;
	source?.setAttribute(VIEW_TEXT_ATTR, '');
	// Its line breaks are text, so they show as breaks: the caret's line moves read them.
	if (source) source.style.whiteSpace = 'pre-wrap';
	let target: HTMLElement | null = $state(null);
	let revealed = $state(false);
	let focusedWithin = $state(false);
	let typed: string | null = $state(null);
	// What `ctx.typed` hands the drawing: the typed text inside the editor's markers.
	let typedText: string | null = null;
	let generation = $state(0);
	let drawn: Drawn<unknown> | null = null;
	// The block type's answers, one watch for all its drawings, so a mount asks nothing it holds.
	let keys: KeyWatch | null = null;
	// The answers' version the drawing last saw.
	let heard = 0;

	// Functions over state, not deriveds: a key handler resuming after the block unmounted still
	// reads them, and a derived read past its effect warns.
	const focused = () => (view.edit === 'source' ? revealed : focusedWithin);
	const leafEl = () =>
		!target || view.edit === 'box' ? null : view.edit === 'text' || revealed ? source : null;

	const leafDeps = {
		getNode: () => node,
		getIndex: () => index,
		getPath: () => myPath,
		getEl: leafEl,
		singleLine: view.singleLine,
		renderSource: view.renderSource,
		onSourceEdit: (text: string) => {
			typedText = view.textOf ? view.textOf(text) : text;
			typed = text;
		}
	};
	const kindPaints = view.paintsText ?? view.renderSource !== undefined;
	const leaf =
		view.edit === 'source'
			? createSourceLeaf(
					{
						...leafDeps,
						mode: 'render-primary',
						reshapeSource: view.reshapeSource,
						isRevealed: () => revealed,
						setRevealed: (value) => {
							revealed = value;
							// At once, not in an effect: the leaf focuses the text next, and a hidden
							// element takes no focus.
							source.hidden = !value;
							if (!value) typed = null;
						}
					},
					kindPaints
				)
			: view.edit === 'text'
				? createSourceLeaf(leafDeps, kindPaints)
				: null;
	if (leaf) {
		bindLeafSurface({
			getEl: leafEl,
			props: () => leaf.surfaceProps as unknown as Record<string | symbol, unknown>
		});
	}
	if (leaf && view.edit === 'source') {
		// The whole folded drawing is one click target that opens the text.
		bindLeafSurface({
			getEl: () => (revealed ? null : target),
			props: () => leaf.renderProps as unknown as Record<string | symbol, unknown>
		});
	}

	const box =
		view.edit === 'box'
			? createDrawnBox({
					getNode: () => node,
					getIndex: () => index,
					getPath: () => myPath,
					getTarget: () => target,
					drawn: () => drawn
				})
			: null;

	// ── A fold ────────────────────────────────────────────────────────────────
	// Reading mode folds without writing, and leaving it shows what the bytes say again.
	let readerClosed: boolean | null = $state(null);
	const reading = () => editorDoc.reading.mode() === 'reading';
	const closedByData = () => view.closable?.closed(getPluginMetadata<object>(node) ?? {}) ?? false;
	const closedNow = () => (reading() ? (readerClosed ?? closedByData()) : closedByData());
	if (view.closable) {
		$effect(() => {
			if (!reading() && untrack(() => readerClosed) !== null) readerClosed = null;
		});
	}

	function setClosed(closed: boolean): void {
		const closable = view.closable;
		// A drawing its block outlived would write the block now at that block's index.
		if (!closable || !container || !target) return;
		if (reading()) {
			readerClosed = closed;
			return;
		}
		if (closed === closedByData()) return;
		// Read at the click, never reactively: a caret in the body goes to the title row, one on the
		// row stays there, and a range across blocks keeps its ends.
		const at = services?.selection.ownsRange ? null : container.containerApi.getCursorPosition?.();
		const onRow = at != null && at.path.length === 1 && at.path[0] === 0;
		const inBody = closed && at != null && at.path[0] >= 1;
		const data = closable.set(getPluginMetadata<object>(node) ?? {}, closed);
		void container.updateOwnMetadata(
			data as Record<string, unknown>,
			onRow || inBody ? { caret: { path: [0], offset: onRow ? at.offset : 0 } } : undefined
		);
	}

	// What a marker's link reads: this block's plugin's editor, and the host's link click.
	const markerHost: MarkerHost = {
		get editor() {
			return editorDoc.scopedEditor(pluginOfKind(node.kind));
		},
		follows: (click) => policies.activationClick(click),
		get reading() {
			return reading();
		}
	};

	const container =
		view.edit === 'container'
			? createContainerBlock({
					getNode: () => node,
					getIndex: () => index,
					getPath: () => myPath,
					getBoxEl: () => childBox ?? undefined,
					...(view.closable && { isCollapsed: closedNow }),
					...(view.titleRow && { titleRow: view.titleRow }),
					...(view.ambientPrefix && {
						getAmbientPrefix: () => view.ambientPrefix!(node, markerHost)
					})
				})
			: null;
	// Read after the container factory, which sets the children's windowing context.
	const contexts = getAllContexts();

	export function viewRef(): BlockComponent | undefined {
		return leaf?.blockApi ?? box?.blockApi ?? container?.containerApi;
	}

	// ── The drawing's context ──────────────────────────────────────────────────

	const render = createRenderCache({
		theme: () => policies.theme(),
		// The bytes as typed while the source is open, so a live preview through it follows the keys.
		bytes: () => typed ?? node.raw,
		keepScroll: () => keepScroll()
	});

	function keepScroll(): () => Promise<void> {
		return services ? services.scrollOwner.keep() : () => Promise.resolve();
	}

	const ctx: TextDrawContext & BoxDrawContext & ContainerDrawContext = {
		get editor() {
			return editorDoc.scopedEditor(pluginOfKind(node.kind));
		},
		get mode() {
			return modeOf(editorDoc.reading.mode());
		},
		get theme() {
			return policies.theme();
		},
		get focused() {
			return focused();
		},
		get depends() {
			return keys?.keys() ?? NONE;
		},
		source,
		get typed() {
			return typed === null ? null : typedText;
		},
		render,
		keepScroll,
		follows: (event) => ('key' in event ? followsKey(event) : policies.activationClick(event)),
		children: childBox!,
		get title() {
			return container && reservedChromeKindOf(node.kind) !== undefined
				? blockContentElAt(childBox!, [...myPath, 0])
				: null;
		},
		get closed() {
			return closedNow();
		},
		setClosed,
		get drag() {
			const slot = dragSlot();
			return slot === null ? null : { slot };
		},
		get imports() {
			return importsHere();
		},
		leave(edge, x) {
			if (!box || !target) return;
			box.leave(edge, x === undefined ? null : editorXOf(target, x));
		},
		focusWhole: () => box?.focusWhole()
	};

	const read = () =>
		services ? services.read.blockOf(node, myPath) : makeBlock(node, DETACHED_READING, null);
	const dragSlot = () => (container && services?.dragSlot(myPath)) ?? null;
	const importsHere = () => (container && services?.importsIn(myPath)) || NONE;
	const NONE: readonly never[] = Object.freeze([]);

	// ── Mount, update, destroy ────────────────────────────────────────────────

	function report(error: unknown): void {
		warnIfForeignRuntime(error, `block ${node.kind}`);
		services?.events.emit('error', { origin: 'render', error, context: { path: myPath } });
	}

	function mountDrawing(el: HTMLElement): () => void {
		return untrack(() => {
			const text = view.edit === 'text' || view.edit === 'source';
			if (text) el.setAttribute(VIEW_TEXT_HOST_ATTR, '');
			if (view.edit === 'source') source.hidden = !revealed;
			// Mounted before `draw`, so the children are in place wherever the drawing puts them.
			const list =
				container &&
				mount(BlockList, { target: childBox!, props: container.blockListProps, context: contexts });
			if (view.depends && services) {
				keys ??= services.read.keys(view.depends, dependsReport(services, node.kind));
				heard = keys.version();
			}
			// A redraw finds the text the editor painted already in place, which is no drawing's.
			const painted = devChecksOn && text ? [...source.children] : [];
			const made = view.draw(read(), ctx);
			if (devChecksOn && keys && !made.update) warnUnheard(view, node.kind);
			drawn = made;
			el.append(made.dom);
			target = el;
			const host = el.parentElement as (HTMLElement & { [CARET_AT]?: unknown }) | null;
			if (host) host[CARET_AT] = (x: number, y: number) => clickedAt(made, x, y);
			// On the block's own element, which each drawing gets anew; read per call, as a
			// framework component declares its parts once it has rendered.
			(el as HTMLElement & { [CONTROLS_AT]?: unknown })[CONTROLS_AT] = () => made.controls;
			const unhold = services?.drafts.holdSave(() => saveOf(made));
			const mountedOn = { stamp: services?.stamps.current(), generation };
			seen = watched();
			if (text) assertInvariant('dom-view-content', () => checkDomViewContent(el, source, painted));
			const offs = [
				...(container ? [on(el, 'keydown', container.handleKeydown)] : []),
				on(el, 'focusin', () => (focusedWithin = true)),
				on(el, 'focusout', (e) => (focusedWithin = el.contains(e.relatedTarget as Node))),
				...['pointerdown', 'mousedown'].map((type) =>
					on(el, type, (e) => keepPress(made, e), { capture: true })
				),
				...(devChecksOn ? watchStoppedPresses(el, () => node.kind) : [])
			];
			// Still in the live document, as windowing leaves it, and not redrawn at the drawing's ask.
			const stays = (at: { path: number[]; node: NodeView }) =>
				mountedOn.stamp?.live &&
				generation === mountedOn.generation &&
				nodeAt(editorDoc.doc(), at.path) === at.node;
			return () => {
				offs.forEach((off) => off());
				unhold?.();
				drawn = null;
				target = null;
				if (list) void unmount(list);
				made.dom.remove();
				// A render reads the document as it was, so the drawing saves once the render is done, if
				// its block stays; no engine but Chromium fires a removed field's blur.
				if (!made.save || !mountedOn.stamp?.live) return destroyDrawing(made);
				// Read now: once the render is done, the props belong to a destroyed component.
				const at = { path: myPath, node };
				void rendered().then(() => {
					if (stays(at)) saveOf(made);
					destroyDrawing(made);
				});
			};
		});
	}

	// A click on the drawing's picture of the text lands at that offset of the text. Read per click:
	// a framework component declares its `caret` once it has rendered.
	function clickedAt(made: Drawn<unknown>, x: number, y: number): number | null {
		const caret = made.caret;
		if (!caret) return null;
		// An element with no text to measure (an empty caption) lands at the text's start.
		const at =
			typeof caret === 'function'
				? caret(viewportPointAt(x, y))
				: (caretOffsetAtPoint(caret, x, y) ?? 0);
		return at === null ? null : getContentRange(node).start + at;
	}

	function destroyDrawing(made: Drawn<unknown>): void {
		try {
			// A framework's unmount (React's block) hands back a promise, whose rejection is reported too.
			void Promise.resolve(made.destroy?.()).catch(report);
		} catch (error) {
			report(error);
		}
	}

	// A throw is the plugin's, reported, and the undo or mode change still goes on.
	function saveOf(made: Drawn<unknown>): void {
		try {
			made.save?.();
		} catch (error) {
			report(error);
		}
	}

	// A press the drawing keeps reads as its own gesture to the editor's handlers, which run before
	// the document hears it bubble; the mark goes once the document has.
	function keepPress(made: Drawn<unknown>, e: Event): void {
		if (!made.keep?.(e)) return;
		made.dom.setAttribute(POINTER_GESTURE_ATTR, '');
		const unmark = () => made.dom.removeAttribute(POINTER_GESTURE_ATTR);
		document.addEventListener(e.type, unmark, { once: true });
	}

	interface Watched {
		written: unknown[];
		shown: unknown[];
	}

	function watched(): Watched {
		const mode = editorDoc.reading.mode();
		return {
			written: [node.raw, typed],
			shown: [
				myPath.join(),
				mode,
				policies.theme(),
				focused(),
				closedNow(),
				dragSlot(),
				importsHere().length
			]
		};
	}

	const same = (now: unknown[], before: unknown[]) =>
		now.every((value, i) => Object.is(value, before[i]));

	let seen: Watched = { written: [], shown: [] };
	$effect(() => {
		const now = watched();
		// Every write or definition change, for a drawing with `depends`: its answers say whether
		// `update` runs.
		if (view.depends) editorDoc.piecesVersion();
		untrack(() => {
			const answered = keys?.version() ?? 0;
			const sameView = answered === heard && same(now.shown, seen.shown);
			if (!drawn || (sameView && same(now.written, seen.written))) return;
			seen = now;
			heard = answered;
			// Keeping the scroll reads every mounted block's box, and with no `update` nothing redraws.
			if (!drawn.update) return;
			// An edit with the caret in the block's own text or children grows where the caret is; a
			// box's bytes change at its own commit, which can swap what it shows.
			const inPlace = sameView && focused() && view.edit !== 'box';
			const restore = inPlace ? null : keepScroll();
			if (drawn.update(read(), ctx) === false) generation++;
			void restore?.();
		});
	});
</script>

{#key generation}
	<div {@attach mountDrawing}></div>
{/key}
