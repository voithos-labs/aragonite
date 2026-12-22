/**
 * Files an undeclared divergence under its cause. A cause GitHub reads as no difference (a lone
 * `\r` is a line ending, a tab stops every four columns) is proven by rewriting the document that
 * way and finding the editor then agrees; the rest are predicates over the document and the first
 * difference. First match wins, and a divergence nothing matches is `unclassified`.
 */
import { metadataOf, type CstNode } from '#lib/core/nodes.js';
import type { OutlineLine } from './block-outline';
import { diffOutlines, type OutlineReading } from './differ';
import { enclosing, isWideGapItem } from './excuses';

export interface FindingContext {
	input: string;
	reading: OutlineReading;
	read: (line: string) => string;
}

interface FindingClass {
	name: string;
	test(context: FindingContext, at: number): boolean;
}

// ── Classes ──────────────────────────────────────────────────────────────────

const MARKER = String.raw`(?:[-*+]|\d{1,9}[.)])`;
const TASK_MARKER = new RegExp(`${MARKER}[ \\t]+\\[[ xX]\\]`);
const QUOTE_PREFIX = /^[ \t]*>[ \t>]*/;
const LIST_PREFIX = new RegExp(`^[ \\t>]*(?:${MARKER}(?=[ \\t])[ \\t]*)+`);
const LEADING = /^[ \t>]*/;
/** A comment, instruction, declaration or CDATA opened on a container's line: an HTML parser runs
 *  it on past the container's end, over what GitHub would show. */
const COMMENT_IN_CONTAINER = new RegExp(
	`(?:^|[\\r\\n])[ \\t]*(?:>|${MARKER}[ \\t])[^\\r\\n]*<(?:!--|\\?|!\\[CDATA\\[|![A-Za-z])`
);

/** A block-level tag after text on its line, which an HTML parser lifts out of the paragraph. */
const INLINE_BLOCK_TAG =
	/[^\s>][^\r\n]*<(?:p|div|details|pre|table|ul|ol|h[1-6]|blockquote|hr|section)\b/i;

export const FINDING_CLASSES: FindingClass[] = [
	{ name: 'lone carriage return', test: (c) => agreesAfter(c, withLineFeeds) },
	{ name: 'tab after a quote marker', test: (c) => agreesAfter(c, tabsExpandedIn(QUOTE_PREFIX)) },
	{ name: 'tab after a list marker', test: (c) => agreesAfter(c, tabsExpandedIn(LIST_PREFIX)) },
	{
		name: 'tab in a line indent',
		test: (c) => agreesAfter(c, tabsExpandedIn(LIST_PREFIX, LEADING))
	},
	{
		name: 'lone carriage return and a tab',
		test: (c) => agreesAfter(c, (input) => tabsExpandedIn(/^.*$/)(withLineFeeds(input)))
	},
	{
		name: 'bare link after an open bracket',
		test: ({ input, reading }, at) =>
			count(lineAt(reading.explained.theirs, at), 'autolink') !==
				count(lineAt(reading.explained.ours, at), 'autolink') &&
			/\[[^\]\r\n]*(?:www\.|https?:[/]{2}|[\w.+-]+@)/.test(input)
	},
	{
		name: 'emphasis pairing',
		test: ({ reading }, at) => {
			const [ours, theirs] = [reading.explained.ours, reading.explained.theirs].map(
				(lines) => lines[at]?.line ?? ''
			);
			return ours !== '' && ours !== theirs && withoutEmphasis(ours) === withoutEmphasis(theirs);
		}
	},
	{
		name: 'block tag inline (outline reader limit)',
		test: ({ input, reading }, at) =>
			/\bhtml\b/.test(lineAt(reading.explained.ours, at)) && INLINE_BLOCK_TAG.test(input)
	},
	{
		name: 'lone pipe line',
		test: ({ input, reading }, at) =>
			/(?:^|[\r\n])[ \t>]*\|[ \t]*(?:\r\n|\n|\r|$)/.test(input) &&
			(/table|row/.test(
				lineAt(reading.explained.ours, at) + lineAt(reading.explained.theirs, at)
			) ||
				reading.declared.some((name) => TABLE_DECLARATIONS.has(name)))
	},
	{
		name: 'lazy line under a quote that holds no paragraph',
		test: (c) => agreesAfter(c, quoteLinesSeparated)
	},
	{
		name: 'setext underline as a lazy line',
		test: ({ input, reading }, at) => {
			const pair = [lineAt(reading.explained.ours, at), lineAt(reading.explained.theirs, at)];
			return (
				/(?:^|[\r\n])[ \t]*(?:=+|-+)[ \t]*(?:\r\n|\n|\r|$)/.test(input) &&
				pair.some((line) => /heading [12]/.test(line)) &&
				pair.some((line) => /paragraph|list|item/.test(line))
			);
		}
	},
	{
		name: 'bullet character change',
		test: ({ input, reading }, at) => {
			const pair = [lineAt(reading.explained.ours, at), lineAt(reading.explained.theirs, at)];
			const families = new Set(
				[...input.matchAll(new RegExp(`(?:^|[\\r\\n])[ \\t>]*(${MARKER})(?:[ \\t]|$)`, 'g'))].map(
					([, marker]) => marker.slice(-1)
				)
			);
			return (
				families.size > 1 && pair.some((l) => /^item/.test(l)) && pair.some((l) => /^list/.test(l))
			);
		}
	},
	{
		name: 'line after a definition read as its own block',
		test: ({ input, reading }, at) =>
			reading.explained.ours[at]?.previous?.kind === 'linkReferenceDefinition' ||
			(/(?:^|[\r\n])[ >]{0,3}\[[^\]\r\n]+\]:[^\r\n]*(?:\r\n|\n|\r)(?: {4}|\t)/.test(input) &&
				/code_block/.test(
					lineAt(reading.explained.ours, at) + lineAt(reading.explained.theirs, at)
				))
	},
	{
		name: 'indented code as a quote lazy line',
		test: ({ input, reading }, at) =>
			/(?:^|[\r\n])[ \t]*>[^\r\n]*(?:\r\n|\n|\r)(?: {4}|\t)/.test(input) &&
			/code_block/.test(lineAt(reading.explained.ours, at) + lineAt(reading.explained.theirs, at))
	},
	{
		name: 'open fence continuing an item',
		test: ({ reading }, at) =>
			reading.explained.ours
				.slice(0, at + 1)
				.some(({ node }) => node?.kind === 'listItem' && holdsOpenFence(node))
	},
	{
		name: 'content column under a wide gap',
		test: ({ reading }, at) => reading.explained.ours.slice(0, at + 1).some(isWideGapItem)
	},
	{
		name: 'task marker',
		test: ({ input, reading }, at) => {
			if (!TASK_MARKER.test(input)) return false;
			const ours = reading.explained.ours;
			const item = enclosing(
				ours,
				Math.min(at, ours.length - 1),
				({ node }) => node?.kind === 'listItem'
			);
			return (
				(item !== null && metadataOf(ours[item].node!, 'listItem').taskItem) ||
				/^item/.test(lineAt(ours, at) + lineAt(reading.explained.theirs, at))
			);
		}
	},
	{
		name: 'comment-like HTML in a container (outline reader limit)',
		test: ({ input, reading }) =>
			COMMENT_IN_CONTAINER.test(input) &&
			reading.explained.ours.length > reading.explained.theirs.length
	}
];

export const UNCLASSIFIED = 'unclassified';

const TABLE_DECLARATIONS = new Set([
	'lazy-delimiter-row',
	'header-opening-its-own-block',
	'pipeless-header',
	'definition-above-table'
]);

/** The cause a divergent reading is filed under. */
export function classifyFinding(context: FindingContext): string {
	const at = context.reading.divergence?.at ?? -1;
	return FINDING_CLASSES.find((finding) => finding.test(context, at))?.name ?? UNCLASSIFIED;
}

// ── Rewrites GitHub reads as no change ───────────────────────────────────────

function agreesAfter({ input, reading, read }: FindingContext, rewrite: (s: string) => string) {
	const rewritten = rewrite(input);
	return rewritten !== input && diffOutlines(rewritten, reading.theirs, read).divergence === null;
}

/** A blank line before each line that follows a quote line without a marker of its own: a lazy
 *  line continues only a paragraph, so where none is open GitHub reads the two alike. */
function quoteLinesSeparated(input: string): string {
	return input.replace(
		/(^|[\r\n])([ \t]*>[^\r\n]*)(\r\n|\n|\r)(?![ \t]*>|[ \t]*(?:\r|\n|$))/g,
		'$1$2$3$3'
	);
}

function withLineFeeds(input: string): string {
	return input.replace(/\r(?!\n)/g, '\n');
}

/** Tabs inside each line's `region` (and `also`) as spaces to the next multiple of four columns. */
function tabsExpandedIn(region: RegExp, also?: RegExp): (input: string) => string {
	return (input) =>
		input.replace(/[^\r\n]+/g, (line) => {
			const end = Math.max(region.exec(line)?.[0].length ?? 0, also?.exec(line)?.[0].length ?? 0);
			let column = 0;
			const expanded = line.slice(0, end).replace(/[^\t]*\t/g, (run) => {
				column += run.length - 1;
				const width = 4 - (column % 4);
				column += width;
				return run.slice(0, -1) + ' '.repeat(width);
			});
			return expanded + line.slice(end);
		});
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function lineAt(lines: OutlineLine[], at: number): string {
	return lines[at]?.line.trim() ?? '';
}

function count(line: string, format: string): number {
	return line.split(new RegExp(`\\b${format}\\b`)).length - 1;
}

/** The line with its emphasis formats gone, its indent kept. */
function withoutEmphasis(line: string): string {
	const indent = /^ */.exec(line)![0];
	const formats = line
		.slice(indent.length)
		.replace(/\b(?:em|strong|del)\b/g, '')
		.replace(/[()]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return indent + formats;
}

function holdsOpenFence(node: CstNode): boolean {
	return (node.children ?? []).some(
		(child) =>
			(child.kind === 'fencedCode' && !metadataOf(child, 'fencedCode').closed) ||
			holdsOpenFence(child)
	);
}
