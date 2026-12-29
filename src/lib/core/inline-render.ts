/**
 * DOM renderer for inline node trees. Over a widget-free range the fragment's textContent equals
 * raw.slice. Widgets break that by design, contributing their own text or none and carrying their
 * source bytes on `data-source-*`, so a raw offset is recovered only through the shared DOM
 * traversal (browser/offsets.ts), never by counting textContent (G2.4). Which of the spans
 * built here a mode leaves on screen is `inline/visibility.ts`.
 */

import type { InlineNode } from './nodes';
import {
	buildCoreInlineWidget,
	isFrameWidget,
	type WidgetBuildOptions
} from './inline/inline-widgets';
import { FRAME_ATTR } from './inline/widget-shell';
import { codeFenceWidth } from './inline/scan/code-span';
import { isAllowedHrefScheme } from './url-policy';
import { firstDisplayLine, isBlankText } from './lines';

// ── Render options ──────────────────────────────────────────────────────────

export type ImageLoadPolicy = 'auto' | 'placeholder';

export interface RenderInlineOptions extends WidgetBuildOptions {
	renderImagesAsWidgets?: boolean;
	resolveImageUrl?: (rawUrl: string) => string;
	/** Render-time href rewrite for links/autolinks (default identity). */
	resolveLinkUrl?: (rawUrl: string) => string;
	/** Whether remote images auto-load (default) or defer to a placeholder. */
	imageLoadPolicy?: ImageLoadPolicy;
	/** Injected by the component layer so `core/` owns no image specifics; absent renders alt-only. */
	buildImageWidget?: (
		node: InlineNode,
		raw: string,
		opts: {
			resolveImageUrl: (rawUrl: string) => string;
			imageLoadPolicy: ImageLoadPolicy;
		}
	) => Node;
	/** The lines a pending hard break opened past the text (Shift+Enter at a block's end, which
	 *  writes no byte until the next insertion); 0 or absent for none. */
	pendingBreaks?: number;
	/** Write each construct's raw range onto its marker spans as data attributes, for the
	 *  preview-inline reveal. Off by default, so the DOM stays byte-identical elsewhere. */
	tagConstructMarkers?: boolean;
	/** The raw range of a shown widget source: a widget overlapping it draws as its bytes. */
	shownSource?: { start: number; end: number };
	/** Keeps the pooled instance of a widget drawn as its source alive for when it draws again. */
	retainViewWidget?: (node: InlineNode, raw: string) => void;
	/** Hands a construct's own text that goes somewhere to the click the host picked for links. */
	followText?: (node: InlineNode, el: HTMLElement) => void;
}

/** On the element a construct that encloses text (`wrap`) draws it in, there with no text too. */
export const ENCLOSED_ATTR = 'data-enclosed';

// ── Marker helpers ──────────────────────────────────────────────────────────

function markerSpan(text: string): HTMLSpanElement {
	const span = document.createElement('span');
	span.className = 'md-marker';
	span.textContent = text;
	return span;
}

/** A hard break's marker. Trailing spaces are blank even where markers paint, so they get a wrapper
 *  source mode draws a return glyph on; it holds no text, so offsets and a copy read the bytes. */
function hardBreakMarker(marker: string): HTMLSpanElement {
	const span = markerSpan(marker);
	if (!marker.startsWith(' ')) return span;
	const mark = document.createElement('span');
	mark.className = 'md-hard-break';
	mark.appendChild(span);
	return mark;
}

function tagConstruct(el: HTMLElement, node: InlineNode, opts: RenderInlineOptions): HTMLElement {
	if (opts.tagConstructMarkers) {
		el.setAttribute('data-construct-start', String(node.start));
		el.setAttribute('data-construct-end', String(node.end));
	}
	return el;
}

// The verbatim-source fallback for kinds that render no widget, so every character round-trips.
function sourceSpan(raw: string, node: InlineNode, className: string): HTMLSpanElement {
	const span = document.createElement('span');
	span.className = className;
	span.textContent = raw.slice(node.start, node.end);
	return span;
}

/** The one href path every DOM sink goes through: a consumer's rewrite, then the scheme allowlist.
 *  Undefined means render inert. */
export function resolveHref(
	opts: Pick<RenderInlineOptions, 'resolveLinkUrl'>,
	url: string | undefined
): string | undefined {
	if (url === undefined) return undefined;
	const resolved = (opts.resolveLinkUrl ?? ((u) => u))(url);
	// A type-violating resolver returning null/undefined degrades to an inert span, never a throw.
	if (typeof resolved !== 'string') return undefined;
	return isAllowedHrefScheme(resolved) ? resolved : undefined;
}

// ── Inline code ─────────────────────────────────────────────────────────────

function renderInlineCode(
	node: InlineNode,
	raw: string,
	opts: RenderInlineOptions
): DocumentFragment {
	const frag = document.createDocumentFragment();
	const fence = codeFenceWidth(node);
	const contentStart = node.start + fence;
	const contentEnd = node.end - fence;

	frag.appendChild(tagConstruct(markerSpan(raw.slice(node.start, contentStart)), node, opts));

	const code = document.createElement('code');
	code.className = 'inline-code-content';
	code.textContent = raw.slice(contentStart, contentEnd);
	frag.appendChild(code);

	frag.appendChild(tagConstruct(markerSpan(raw.slice(contentEnd, node.end)), node, opts));
	return frag;
}

// ── Nesting frames ───────────────────────────────────────────────────────────

/** One construct's pending child render, assembled by `close`. Children gather in a detached
 *  fragment, which keeps each insertion O(1) rather than O(depth). */
interface RenderFrame {
	nodes: InlineNode[];
	index: number;
	content: DocumentFragment;
	close: ((content: DocumentFragment) => void) | null;
}

// ── Wrapped spans (emphasis / strong / strikethrough) ───────────────────────

function openWrapped(
	node: InlineNode,
	raw: string,
	tag: string,
	opts: RenderInlineOptions,
	container: Node,
	className: string | null = null,
	encloses = false
): RenderFrame {
	const children = node.children ?? [];

	let openEnd: number;
	let closeStart: number;

	if (node.content) {
		({ start: openEnd, end: closeStart } = node.content);
	} else if (children.length > 0) {
		openEnd = children[0].start;
		closeStart = children[children.length - 1].end;
	} else {
		// No children, so the entire interior is markers; split it in half.
		const mid = node.start + Math.floor((node.end - node.start) / 2);
		openEnd = mid;
		closeStart = mid;
	}

	container.appendChild(tagConstruct(markerSpan(raw.slice(node.start, openEnd)), node, opts));
	const wrapper = document.createElement(tag);
	if (className) wrapper.className = className;
	if (encloses) wrapper.setAttribute(ENCLOSED_ATTR, '');
	const closeMarker = tagConstruct(markerSpan(raw.slice(closeStart, node.end)), node, opts);

	return {
		nodes: children,
		index: 0,
		content: document.createDocumentFragment(),
		close(content) {
			wrapper.appendChild(content);
			container.appendChild(wrapper);
			container.appendChild(closeMarker);
		}
	};
}

// ── Links ────────────────────────────────────────────────────────────────────

// Markers come from raw.slice, since the parsed url/title can differ from the source bytes. Split
// points clamp to node.end: a plugin-made node need not carry GFM's own link bytes (G2.4).
function openLink(
	node: InlineNode,
	raw: string,
	opts: RenderInlineOptions,
	container: Node
): RenderFrame | null {
	const children = node.children ?? [];
	if (children.length === 0) {
		// Empty link text: [](url)
		const bracket = raw.indexOf(']', node.start);
		const mid = bracket !== -1 && bracket < node.end ? bracket : node.end;
		container.appendChild(tagConstruct(markerSpan(raw.slice(node.start, mid)), node, opts));
		if (mid < node.end) {
			container.appendChild(tagConstruct(markerSpan(raw.slice(mid, node.end)), node, opts));
		}
		return null;
	}

	const lastChild = children[children.length - 1];
	// The close marker splits into the text bracket's `]` and the trailing marker. Reference forms
	// get their own `md-ref-label` class so CSS can style the label as metadata.
	const closingTextBracket =
		lastChild.end < node.end && raw[lastChild.end] === ']'
			? raw.slice(lastChild.end, lastChild.end + 1)
			: '';
	const trailingMarker = raw.slice(lastChild.end + (closingTextBracket ? 1 : 0), node.end);

	container.appendChild(
		tagConstruct(markerSpan(raw.slice(node.start, children[0].start)), node, opts)
	);
	const href = resolveHref(opts, node.url);
	const linkEl = document.createElement(href !== undefined ? 'a' : 'span');
	linkEl.className = href !== undefined ? 'md-link-content' : 'md-link-content md-link-blocked';
	if (href !== undefined) {
		linkEl.setAttribute('href', href);
		// The author's title, else the resolved destination: live mode hides the URL, and hover
		// is the one affordance disclosing where an untitled link actually goes.
		linkEl.setAttribute('title', node.title ?? href);
	}

	const trailing: Node[] = [];
	if (closingTextBracket) {
		trailing.push(tagConstruct(markerSpan(closingTextBracket), node, opts));
	}
	if (trailingMarker) {
		if (node.label !== undefined) {
			const span = document.createElement('span');
			span.className = 'md-ref-label';
			span.textContent = trailingMarker;
			trailing.push(tagConstruct(span, node, opts));
		} else {
			trailing.push(tagConstruct(markerSpan(trailingMarker), node, opts));
		}
	}

	return {
		nodes: children,
		index: 0,
		content: document.createDocumentFragment(),
		close(content) {
			linkEl.appendChild(content);
			container.appendChild(linkEl);
			for (const marker of trailing) container.appendChild(marker);
		}
	};
}

// ── Autolinks ────────────────────────────────────────────────────────────────

/** The angle form's `<`/`>` render as markers the mode CSS can hide. The text is read off the raw
 *  bytes, never `node.url`, which a bare form may synthesize (`http://`, `mailto:`). */
function appendAutolink(
	node: InlineNode,
	raw: string,
	opts: RenderInlineOptions,
	container: Node
): void {
	const href = resolveHref(opts, node.url);
	const el = document.createElement(href !== undefined ? 'a' : 'span');
	el.className = href !== undefined ? 'md-autolink' : 'md-autolink md-link-blocked';
	if (href !== undefined) el.setAttribute('href', href);

	const textStart = node.angle ? node.start + 1 : node.start;
	const textEnd = node.angle ? node.end - 1 : node.end;
	el.textContent = raw.slice(textStart, textEnd);

	if (node.angle) container.appendChild(markerSpan(raw.slice(node.start, textStart)));
	container.appendChild(el);
	if (node.angle) container.appendChild(markerSpan(raw.slice(textEnd, node.end)));
}

// ── Images ───────────────────────────────────────────────────────────────────

/**
 * The widget-free image path (a kind that declines image widgets, or no injected builder).
 * The alt text stays undimmed, so a reading-mode marker collapse leaves it behind.
 */
function appendImageSource(
	node: InlineNode,
	raw: string,
	opts: RenderInlineOptions,
	container: Node
): void {
	const altText = node.alt ?? '';
	const altStart = node.start + 2;
	const altEnd = altStart + altText.length;
	// `alt` only locates the split, and only where it is literally those bytes, since a plugin-made
	// image need not be GFM's; an unlocatable one falls back to unmarked source.
	if (altEnd > node.end || !raw.startsWith(altText, altStart)) {
		container.appendChild(document.createTextNode(raw.slice(node.start, node.end)));
		return;
	}
	container.appendChild(tagConstruct(markerSpan(raw.slice(node.start, altStart)), node, opts));
	container.appendChild(document.createTextNode(raw.slice(altStart, altEnd)));
	container.appendChild(tagConstruct(markerSpan(raw.slice(altEnd, node.end)), node, opts));
}

// ── Main renderer ────────────────────────────────────────────────────────────

function overlapsShownSource(node: InlineNode, shown?: { start: number; end: number }): boolean {
	return shown !== undefined && node.start < shown.end && node.end > shown.start;
}

/** Returns a frame for the node's children; the driver owns the descent, off the call stack. */
function renderNode(
	node: InlineNode,
	raw: string,
	opts: RenderInlineOptions,
	container: Node
): RenderFrame | null {
	switch (node.kind) {
		case 'text':
			container.appendChild(document.createTextNode(raw.slice(node.start, node.end)));
			return null;

		case 'inlineCode':
			container.appendChild(renderInlineCode(node, raw, opts));
			return null;

		case 'emphasis':
			return openWrapped(node, raw, 'em', opts, container);

		case 'strong':
			return openWrapped(node, raw, 'strong', opts, container);

		case 'strikethrough':
			return openWrapped(node, raw, 's', opts, container);

		case 'hardLineBreak': {
			// A text node carries the line ending so textContent equals raw byte-for-byte;
			// a `<br>` would diverge across browsers.
			const breakRaw = raw.slice(node.start, node.end);
			// The marker is the break's first line; a node with no line ending is all marker.
			const lineEndingStart = firstDisplayLine(breakRaw).text.length;
			if (lineEndingStart > 0) {
				container.appendChild(hardBreakMarker(breakRaw.slice(0, lineEndingStart)));
			}
			container.appendChild(document.createTextNode(breakRaw.slice(lineEndingStart)));
			return null;
		}

		case 'link':
			return openLink(node, raw, opts, container);

		case 'image': {
			const renderWidgets = opts.renderImagesAsWidgets ?? true;
			if (renderWidgets && opts.buildImageWidget) {
				container.appendChild(
					stampFrame(
						opts.buildImageWidget(node, raw, {
							resolveImageUrl: opts.resolveImageUrl ?? ((u) => u),
							imageLoadPolicy: opts.imageLoadPolicy ?? 'auto'
						}),
						node,
						opts
					)
				);
			} else {
				appendImageSource(node, raw, opts, container);
			}
			return null;
		}

		case 'autolink':
			appendAutolink(node, raw, opts, container);
			return null;

		case 'escape':
			container.appendChild(markerSpan(raw[node.start]));
			container.appendChild(document.createTextNode(raw.slice(node.start + 1, node.end)));
			return null;

		case 'unresolvedReference':
			container.appendChild(
				sourceSpan(
					raw,
					node,
					node.refKind === 'image'
						? 'md-unresolved-ref md-unresolved-ref-image'
						: 'md-unresolved-ref'
				)
			);
			return null;

		case 'entityReference':
		case 'rawHtml':
		default: {
			const own = opts.grammar.inlines?.().get(node.kind);
			// A plugin mark wraps its text as `**` does, in its own element.
			if (own?.mark)
				return openWrapped(node, raw, own.mark.tag, opts, container, own.mark.className);
			if (own?.encloses) {
				return openWrapped(node, raw, 'span', opts, container, own.className, true);
			}
			// A marker pair's side is all marker, tagged so preview-inline shows it at the caret.
			if (own?.marker) {
				container.appendChild(
					tagConstruct(markerSpan(raw.slice(node.start, node.end)), node, opts)
				);
				return null;
			}
			if (overlapsShownSource(node, opts.shownSource)) {
				opts.retainViewWidget?.(node, raw);
				container.appendChild(document.createTextNode(raw.slice(node.start, node.end)));
				return null;
			}
			// An invisible entity renders no widget and keeps its literal-source span, as does any
			// kind the registry does not own, so every byte round-trips; a construct's `class` styles it.
			const widget = buildCoreInlineWidget(node, raw, opts);
			const drawn =
				(widget && stampFrame(widget, node, opts)) ??
				sourceSpan(
					raw,
					node,
					node.kind === 'entityReference'
						? 'md-entity'
						: node.kind === 'rawHtml'
							? 'md-raw-html'
							: (own?.className ?? 'md-unknown-inline')
				);
			if (own?.follow) opts.followText?.(node, drawn);
			container.appendChild(drawn);
			return null;
		}
	}
}

export function renderInlineNodes(
	nodes: InlineNode[],
	raw: string,
	opts: RenderInlineOptions
): DocumentFragment {
	// Iterative: nesting depth is input-controlled, so per-level recursion overflows the stack and
	// strands the block in the unhealable fallback. `scanChildren` is iterative for the same reason.
	const root: RenderFrame = {
		nodes,
		index: 0,
		content: document.createDocumentFragment(),
		close: null
	};
	const stack: RenderFrame[] = [root];
	while (stack.length > 0) {
		const frame = stack[stack.length - 1];
		if (frame.index === frame.nodes.length) {
			stack.pop();
			frame.close?.(frame.content);
			continue;
		}
		const child = renderNode(frame.nodes[frame.index++], raw, opts, frame.content);
		if (child !== null) stack.push(child);
	}
	paintPendingBreak(opts.pendingBreaks ?? 0, root.content);
	if (!opts.pendingBreaks) anchorFrameLine(nodes, root.content, opts);
	return root.content;
}

/** A `br` anchor for each line a pending break opened, then one more the caret sits before. None
 *  holds text, so the DOM read and every offset skip them. */
function paintPendingBreak(lines: number, frag: DocumentFragment): void {
	if (lines === 0) return;
	for (let i = 0; i <= lines; i++) {
		const br = document.createElement('br');
		br.dataset.caretAnchor = 'break';
		frag.appendChild(br);
	}
}

/** Marks a widget whose kind declares `frame`, which the caret beside it reads. */
function stampFrame<T extends Node>(widget: T, node: InlineNode, opts: RenderInlineOptions): T {
	if (widget instanceof Element && isFrameWidget(node.kind, opts.grammar)) {
		widget.setAttribute(FRAME_ATTR, '');
	}
	return widget;
}

/** A caret anchor after a frame that ends the content, last in the fragment, so the line holds a
 *  text-height box for the bar beside the frame where no text is. It holds no text; offsets skip it. */
function anchorFrameLine(nodes: InlineNode[], frag: DocumentFragment, opts: RenderInlineOptions) {
	let last = nodes[nodes.length - 1];
	while (last?.children?.length && !isFrameWidget(last.kind, opts.grammar)) {
		last = last.children[last.children.length - 1];
	}
	if (!last || !isFrameWidget(last.kind, opts.grammar)) return;
	// A frame drawn as its source (a shown source, a block that renders none) needs no line.
	if (!frag.querySelector(`[${FRAME_ATTR}][data-source-start="${last.start}"]`)) return;
	const br = document.createElement('br');
	br.dataset.caretAnchor = 'frame';
	frag.appendChild(br);
}

/** Whether the content's first source line holds only pictures drawn in `drawn` and whitespace,
 *  seen through wrappers (a link, emphasis): a container's marker beside it sits at its top. */
export function firstLineHoldsOnlyPictures(
	nodes: readonly InlineNode[],
	raw: string,
	opts: Pick<RenderInlineOptions, 'grammar'>,
	drawn: ParentNode
): boolean {
	const stack = [...nodes].reverse();
	let pictures = 0;
	while (stack.length > 0) {
		const node = stack.pop()!;
		if (isFrameWidget(node.kind, opts.grammar)) {
			if (!drawn.querySelector(`[${FRAME_ATTR}][data-source-start="${node.start}"]`)) return false;
			pictures++;
		} else if (node.kind === 'hardLineBreak') {
			break;
		} else if (node.children?.length) {
			for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
		} else if (node.kind !== 'text') {
			return false;
		} else {
			const text = raw.slice(node.start, node.end);
			const lineEnd = text.indexOf('\n');
			if (!isBlankText(text.slice(0, lineEnd < 0 ? undefined : lineEnd))) return false;
			if (lineEnd >= 0) break;
		}
	}
	return pictures > 0;
}

// ── Cursor mapping ───────────────────────────────────────────────────────────

export interface OffsetResult {
	node: InlineNode;
	localOffset: number;
}

/** The leaf containing `offset`, preferring the right node at a boundary; `offset === end` matches
 *  only the last node. The DOM side is `findDomTextOffsetTarget` in `browser/offsets.ts`. */
export function findNodeAtOffset(nodes: InlineNode[], offset: number): OffsetResult | null {
	// Descent never backtracks, the first containing sibling winning its level, so the answer is
	// the deepest containing node.
	let level = nodes;
	let found: OffsetResult | null = null;
	for (;;) {
		const node = containingNode(level, offset);
		if (node === null) return found;
		found = { node, localOffset: offset - node.start };
		if (node.children === undefined || node.children.length === 0) return found;
		level = node.children;
	}
}

/** First node covering `offset`; only the last node claims its own `end`. */
function containingNode(nodes: InlineNode[], offset: number): InlineNode | null {
	for (let i = 0; i < nodes.length; i++) {
		const node = nodes[i];
		const isLast = i === nodes.length - 1;
		if (offset >= node.start && (offset < node.end || (isLast && offset === node.end))) return node;
	}
	return null;
}
