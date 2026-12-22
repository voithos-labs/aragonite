/**
 * A document's block outline, one indented line per block, so a conformance test compares
 * structure without comparing rendered HTML: the editor's parser against commonmark.js in its
 * names, and against GitHub's rendered HTML (or cmark-gfm's) in the GFM outline, which adds tables,
 * heading levels, task items and each block's inline formats.
 */

import { Parser, type Node } from 'commonmark';
import { computeInlineContent } from '#lib/core/inline/index.js';
import { definitionsOf, type LinkReferenceResolver } from '#lib/core/inline/scan/definitions.js';
import { headingLevel, metadataOf, type CstNode, type InlineNode } from '#lib/core/nodes.js';
import { fixtureGrammar, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';

const REFERENCE_BLOCKS = new Set([
	'paragraph',
	'block_quote',
	'list',
	'item',
	'code_block',
	'html_block',
	'heading',
	'thematic_break'
]);

const KIND_AS_REFERENCE: Record<string, string> = {
	paragraph: 'paragraph',
	blockquote: 'block_quote',
	list: 'list',
	listItem: 'item',
	indentedCode: 'code_block',
	fencedCode: 'code_block',
	htmlBlock: 'html_block',
	heading: 'heading',
	setextHeading: 'heading',
	thematicBreak: 'thematic_break'
};

// commonmark.js keeps no node for a link reference definition.
const UNSEEN_BY_REFERENCE = new Set(['linkReferenceDefinition']);

export function referenceOutline(markdown: string): string[] {
	const walker = new Parser().parse(markdown).walker();
	const outline: string[] = [];
	let depth = 0;
	let event: { entering: boolean; node: Node } | null;
	while ((event = walker.next()) !== null) {
		if (!REFERENCE_BLOCKS.has(event.node.type)) continue;
		if (!event.entering) {
			depth--;
			continue;
		}
		outline.push('  '.repeat(depth) + event.node.type);
		// A leaf block reports no exit event, so only a container moves the depth.
		if (event.node.isContainer) depth++;
	}
	return outline;
}

/** The editor's outline in the reference's names; a kind the reference lacks keeps its own. */
export function editorOutline(markdown: string): string[] {
	const outline: string[] = [];
	const visit = (nodes: CstNode[], depth: number): void => {
		for (const node of nodes) {
			if (UNSEEN_BY_REFERENCE.has(node.kind)) continue;
			outline.push('  '.repeat(depth) + (KIND_AS_REFERENCE[node.kind] ?? node.kind));
			if (node.children) visit(node.children, depth + 1);
		}
	};
	visit(parse(markdown).children, 0);
	return outline;
}

// ── The GFM outline ──────────────────────────────────────────────────────────

// A line is a block's kind, then its inline formats when it has any: `paragraph: em(code) link`.
// HTML blocks and link definitions draw no line: GitHub's sanitizer deletes some HTML blocks.

/** One line of a GFM outline: its indented text, and the editor's node it came from, if any. */
export interface OutlineLine {
	line: string;
	node?: CstNode;
	/** Whether a blank line separates the node from the sibling before it. */
	blankBefore?: boolean;
	/** The node's sibling before it, drawn or not. */
	previous?: CstNode;
}

/** The editor's GFM outline of `markdown`, links resolved through its own definitions. */
export function gfmEditorOutline(markdown: string): OutlineLine[] {
	const document = parse(markdown);
	const resolver = definitionsOf(document.children).resolve;
	const outline: OutlineLine[] = [];
	const visit = (nodes: CstNode[], depth: number): void => {
		let blankBefore = false;
		for (const [i, node] of nodes.entries()) {
			const line = editorLine(node, resolver);
			// A run of blank lines past the first reads as an empty paragraph, which draws no line.
			if (line === null) {
				blankBefore = node.kind === 'paragraph';
				continue;
			}
			blankBefore ||= node.leadingTrivia !== '';
			outline.push({ line: '  '.repeat(depth) + line, node, blankBefore, previous: nodes[i - 1] });
			blankBefore = false;
			if (node.kind === 'table') outline.push(...editorRows(node, resolver, depth + 1));
			else if (node.children) visit(node.children, depth + 1);
		}
	};
	visit(document.children, 0);
	return outline;
}

/** The GFM outline of rendered HTML, GitHub's page or cmark-gfm's output alike. */
export function gfmHtmlOutline(html: string): OutlineLine[] {
	const root = htmlRoot(html);
	const body = root.querySelector('article.markdown-body') ?? root;
	const outline: string[] = [];
	walkHtmlBlocks(body, 0, false, outline);
	return outline.map((line) => ({ line }));
}

function editorLine(node: CstNode, resolver: LinkReferenceResolver): string | null {
	switch (node.kind) {
		case 'paragraph': {
			const inline = editorInline(node, resolver);
			return inline === null ? null : withFormats('paragraph', inline);
		}
		case 'heading':
		case 'setextHeading':
			return withFormats(`heading ${headingLevel(node)}`, editorInline(node, resolver) ?? '');
		case 'fencedCode':
		case 'indentedCode':
			return 'code_block';
		case 'thematicBreak':
			return 'thematic_break';
		case 'blockquote':
			return 'block_quote';
		case 'list':
			return metadataOf(node, 'list').ordered ? 'list ordered' : 'list bullet';
		case 'listItem': {
			const { taskItem, taskChecked } = metadataOf(node, 'listItem');
			if (!taskItem) return 'item';
			return taskChecked ? 'item [x]' : 'item [ ]';
		}
		case 'table':
			return 'table';
		default:
			return null;
	}
}

/** A table's rows, each cell's formats; a short row is padded and a long one cut, as GFM renders. */
function editorRows(node: CstNode, resolver: LinkReferenceResolver, depth: number): OutlineLine[] {
	const columns = metadataOf(node, 'table').columnCount;
	return (node.children ?? []).map((row) => {
		const cells = (row.children ?? []).map((cell) => editorInline(cell, resolver) ?? '');
		while (cells.length < columns) cells.push('');
		return { line: '  '.repeat(depth) + rowLine(cells.slice(0, columns)), node: row };
	});
}

/** The formats of a prose block, or null when it holds no content at all. */
function editorInline(node: CstNode, resolver: LinkReferenceResolver): string | null {
	const nodes = computeInlineContent(node, resolver, fixtureGrammar);
	if (nodes.every((child) => child.kind === 'text' && /^[ \t\r\n]*$/.test(child.text ?? ''))) {
		return node.kind === 'paragraph' ? null : '';
	}
	return editorFormats(nodes, node.raw);
}

function editorFormats(nodes: InlineNode[] | undefined, raw: string): string {
	return (nodes ?? [])
		.map((node) => editorFormat(node, raw))
		.filter((format) => format !== '')
		.join(' ');
}

function editorFormat(node: InlineNode, raw: string): string {
	switch (node.kind) {
		case 'emphasis':
			return nested('em', editorFormats(node.children, raw));
		case 'strong':
			return nested('strong', editorFormats(node.children, raw));
		case 'strikethrough':
			return nested('del', editorFormats(node.children, raw));
		case 'link':
			return nested('link', editorFormats(node.children, raw));
		case 'inlineCode':
			return 'code';
		case 'image':
			return 'img';
		case 'autolink':
			return 'autolink';
		case 'rawHtml':
			// An opening or void tag is the element the HTML side sees; a closing tag, a comment or a
			// declaration adds none.
			return /^<[A-Za-z]/.test(raw.slice(node.start, node.end)) ? 'html' : '';
		default:
			return '';
	}
}

// ── Reading rendered HTML ────────────────────────────────────────────────────

/** Needs a DOM: a test reading HTML runs in the jsdom environment. */
function htmlRoot(html: string): HTMLElement {
	const root = document.createElement('div');
	root.innerHTML = html;
	return root;
}

const BLOCK_ELEMENTS = new Set([
	'P',
	'H1',
	'H2',
	'H3',
	'H4',
	'H5',
	'H6',
	'PRE',
	'BLOCKQUOTE',
	'UL',
	'OL',
	'LI',
	'HR',
	'TABLE',
	'DIV',
	'ARTICLE',
	'DETAILS',
	'SECTION'
]);
const BLOCK_SELECTOR = [...BLOCK_ELEMENTS].join(',').toLowerCase();

/** Inline content directly in a list item is its tight paragraph; anywhere else it is HTML. */
function walkHtmlBlocks(
	parent: Element,
	depth: number,
	inlineIsParagraph: boolean,
	outline: string[]
): void {
	let run: ChildNode[] = [];
	const flush = (): void => {
		if (inlineIsParagraph && run.some(holdsInline)) {
			outline.push('  '.repeat(depth) + withFormats('paragraph', htmlFormats(run)));
		}
		run = [];
	};
	for (const child of parent.childNodes) {
		if (!isElement(child) || !isBlock(child)) {
			run.push(child);
			continue;
		}
		flush();
		walkHtmlBlock(child, depth, outline);
	}
	flush();
}

function walkHtmlBlock(element: Element, depth: number, outline: string[]): void {
	const indent = '  '.repeat(depth);
	const tag = element.tagName;
	if (tag === 'P')
		outline.push(indent + withFormats('paragraph', htmlFormats([...element.childNodes])));
	else if (/^H[1-6]$/.test(tag)) {
		outline.push(indent + withFormats(`heading ${tag[1]}`, htmlFormats([...element.childNodes])));
	} else if (tag === 'PRE') {
		if (isCodeBlock(element)) outline.push(indent + 'code_block');
	} else if (tag === 'HR') outline.push(indent + 'thematic_break');
	else if (tag === 'BLOCKQUOTE') {
		outline.push(indent + 'block_quote');
		walkHtmlBlocks(element, depth + 1, false, outline);
	} else if (tag === 'UL' || tag === 'OL') {
		outline.push(indent + (tag === 'OL' ? 'list ordered' : 'list bullet'));
		for (const item of element.children) walkHtmlBlock(item, depth + 1, outline);
	} else if (tag === 'LI') {
		outline.push(indent + itemLine(element));
		walkHtmlBlocks(element, depth + 1, true, outline);
	} else if (tag === 'TABLE') {
		outline.push(indent + 'table');
		for (const row of element.querySelectorAll('tr')) {
			const cells = [...row.children].map((cell) => htmlFormats([...cell.childNodes]));
			outline.push('  '.repeat(depth + 1) + rowLine(cells));
		}
	} else walkHtmlBlocks(element, depth, false, outline);
}

/** cmark-gfm writes `<pre><code>`; GitHub writes that, or a highlighted `<pre>` in a highlight
 *  wrapper. A `<pre>` with neither came from an HTML block. */
function isCodeBlock(pre: Element): boolean {
	return (
		pre.firstElementChild?.tagName === 'CODE' ||
		(pre.parentElement?.classList.contains('highlight') ?? false)
	);
}

/** cmark-gfm puts a task item's checkbox first in the item, GitHub first in its paragraph. */
function itemLine(item: Element): string {
	const first = item.firstElementChild;
	const box = first?.tagName === 'P' ? first.firstElementChild : first;
	if (box?.tagName !== 'INPUT' || box.getAttribute('type') !== 'checkbox') return 'item';
	return box.hasAttribute('checked') ? 'item [x]' : 'item [ ]';
}

function htmlFormats(nodes: ChildNode[]): string {
	return nodes
		.map(htmlFormat)
		.filter((format) => format !== '')
		.join(' ');
}

function htmlFormat(node: ChildNode): string {
	if (!isElement(node)) return '';
	const children = () => htmlFormats([...node.childNodes]);
	switch (node.tagName) {
		case 'EM':
			return nested('em', children());
		case 'STRONG':
			return nested('strong', children());
		case 'DEL':
			return nested('del', children());
		case 'CODE':
			return 'code';
		case 'IMG':
			return 'img';
		case 'A':
			if (isImageWrapper(node)) return 'img';
			if (isAutolink(node)) return 'autolink';
			// GitHub's heading anchor is chrome, not content.
			if (node.classList.contains('anchor')) return '';
			return nested('link', children());
		// A hard break and a raw `<br>` both render as `<br>`, so neither side counts one.
		case 'BR':
		case 'INPUT':
			return '';
		default:
			return ['html', children()].filter(Boolean).join(' ');
	}
}

/** GitHub wraps each image in a link to the image itself. */
function isImageWrapper(anchor: Element): boolean {
	return (
		anchor.getAttribute('target') === '_blank' &&
		anchor.children.length === 1 &&
		anchor.firstElementChild?.tagName === 'IMG' &&
		anchor.textContent === ''
	);
}

/** A link whose text is its own address, as GFM writes an autolink (percent-encoded or not). */
function isAutolink(anchor: Element): boolean {
	const href = anchor.getAttribute('href') ?? '';
	const text = anchor.textContent ?? '';
	const addresses = [text, 'mailto:' + text, 'http://' + text];
	return addresses.includes(href) || addresses.includes(decoded(href));
}

function decoded(href: string): string {
	try {
		return decodeURI(href);
	} catch {
		return href;
	}
}

// ── Shared ───────────────────────────────────────────────────────────────────

function withFormats(kind: string, formats: string): string {
	return formats === '' ? kind : `${kind}: ${formats}`;
}

function nested(format: string, inner: string): string {
	return inner === '' ? format : `${format}(${inner})`;
}

function rowLine(cells: string[]): string {
	return 'row: ' + cells.map((cell) => cell || '_').join(' | ');
}

function holdsInline(node: ChildNode): boolean {
	if (isElement(node)) return node.tagName !== 'INPUT';
	return node.nodeType === 3 && /[^ \t\r\n]/.test(node.textContent ?? '');
}

function isElement(node: ChildNode): node is Element {
	return node.nodeType === 1;
}

/** An inline element holding a block (an unclosed `<span>` an HTML block left open) reads as one. */
function isBlock(element: Element): boolean {
	return BLOCK_ELEMENTS.has(element.tagName) || element.querySelector(BLOCK_SELECTOR) !== null;
}
