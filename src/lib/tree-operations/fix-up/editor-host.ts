// The block parser the list fix-up reads with: the editor's own grammar, plugins included.
import type { CstNode } from '../../core/nodes';
import { splitLines } from '../../core/lines';
import { tableTakesLine } from '../../core/parsers/table';
import {
	unfinishedReadings,
	waitRunsPast,
	closedWaitsOf,
	waitingAboveClosedBy,
	waitingInto,
	type GrammarView
} from '../../schema/block-openers';
import { readAsOpened } from '../../schema/opened-reading';
import { isGridKind, tryGetBlockKindDescriptor } from '../../schema/block-kind-descriptor';
import { childHoldingLastLine, followBytes } from '../../schema/container-raw';
import { endsOnOwnBlankLine } from '../../schema/container-writer';
import { dropChildSpans } from '../../schema/child-spans';
import { cloneMetadata } from '../clone';
import { fragmentReaderAt } from '../list/task-paragraph';
import { itemsShareList } from '../list/list-runs';
import { strandedBreaks } from '../stranded-breaks';
import { changesBetween } from '../byte-changes';
import type { Host } from './types';
import { reservedChromeKindOf } from '../../schema/reserved-chrome';

const hosts = new WeakMap<GrammarView, Host>();

export function editorHost(grammar: GrammarView): Host {
	let host = hosts.get(grammar);
	if (!host) hosts.set(grammar, (host = createHost(grammar)));
	return host;
}

function createHost(grammar: GrammarView): Host {
	return {
		readOpened: (text) => readAsOpened(text, { grammar, scope: 'fragment' }),
		readInSlot: (owner, index, text) => fragmentReaderAt(owner, index, grammar)(text),
		continuesTableAbove: (raw) => {
			const lines = splitLines(raw);
			return lines.length > 0 && tableTakesLine(lines, 0, lines.length, grammar);
		},
		readingsThatMayChange: () => unfinishedReadings(grammar),
		closedWaitsOf,
		waitingAboveClosedBy: (written, above, count) =>
			waitingAboveClosedBy(written, above, count, unfinishedReadings(grammar)),
		waitingInto: (block, at, floor) => waitingInto(block, at, floor, unfinishedReadings(grammar)),
		waitRunsPast: (read, block, from, last) =>
			waitRunsPast(read, block, from, last, unfinishedReadings(grammar)),
		kindTraits: (kind) => {
			const descriptor = tryGetBlockKindDescriptor(kind as CstNode['kind']);
			return {
				bodyWrap: descriptor?.bodyWrap,
				titleRowKind: reservedChromeKindOf(kind as CstNode['kind']),
				container: descriptor?.isContainer === true,
				contextDependent: descriptor?.contextDependentKind === true,
				stripContainer: descriptor?.containerContract === 'strip',
				firstLineMarker: descriptor?.lines?.shape === 'indented',
				grid: isGridKind(kind as CstNode['kind'])
			};
		},
		containerAfterRewrite: (node, rawBefore) => {
			const copy = { ...node };
			if (node.metadata) copy.metadata = cloneMetadata(node.metadata);
			dropChildSpans(copy);
			followBytes(copy, rawBefore, grammar);
			return { node: copy };
		},
		listsContinue: (upper, lower) => itemsShareList(upper.children?.at(-1), lower.children?.[0]),
		childWithLastLine: (node) => childHoldingLastLine(node),
		endsOnOwnBlankLine,
		// The fix-up holds only the blocks before and after, so its edit reads as the one run between.
		strandedBreaks: (before, after) => strandedBreaks(before, after, changesBetween)
	};
}
