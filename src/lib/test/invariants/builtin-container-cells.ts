/**
 * The container cells only the built-in sweep runs, beside the ones `check` runs over a maker's
 * container: the ops a built-in's own context drives (a grid's column insert, an op over two
 * scopes), and the declaration check, which holds a built-in's `container` group to its parse.
 */

import type { AnyBlockKind, CstNode, Document } from '#lib/core/nodes.js';
import { keepOpenTail } from '#lib/tree-operations/fix-up/apply.js';
import { documentLineEnding, splitLines, trailingLineEnding } from '#lib/core/lines.js';
import {
	firstChildUnwrapStrategies,
	middleChildUnwrapStrategies
} from '#lib/editor-actions/unwrap-strategies.js';
import { isDirectiveKind } from '#lib/core/directive/registry.js';
import {
	hasOwnOpener,
	isGridDescriptor,
	type BlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { childHoldingLastLine, lastLine } from '#lib/schema/container-raw.js';
import { writeContainerRaw } from '#lib/schema/container-writer.js';
import { createSharingState } from '#lib/tree-operations/sharing.js';
import { unwrapRoleOf } from '#lib/schema/reserved-chrome.js';
import type { CheckContext } from '#lib/testing/check-context.js';
import {
	assert,
	assertIs,
	fail,
	findFirstOfKind,
	nodeAtPath,
	subjectNode,
	subjectPath,
	type ConformanceCoverage,
	type KitCell
} from '#lib/testing/conformance-core.js';
import {
	CONTAINER_CONFORMANCE_CELLS,
	assertWriterAgreesWithParse,
	type ConformanceCell,
	type ContainerCellContext,
	type ContainerConformanceProfile
} from '#lib/testing/container-conformance.js';

/* -------------------------------------------------------------------------- */
/*                         The built-in profile and cells                     */
/* -------------------------------------------------------------------------- */

/** A built-in's profile: the published one, the coverage of the op over two scopes, and the hooks
 *  for the ops only its own context can drive (a table column insert, a list indent). */
export interface BuiltinContainerProfile extends ContainerConformanceProfile {
	multiScope: ConformanceCoverage;
	drivers?: { gridLocalIndex?: () => Promise<void>; multiScope?: () => Promise<void> };
}

export type BuiltinContainerCell = ConformanceCell | 'multiScope' | 'declarations';

type BuiltinCellContext = Omit<ContainerCellContext, 'profile'> & {
	profile: BuiltinContainerProfile;
};

/** The published cells, a grid's local index driven by its own context, then the two only a
 *  built-in takes; `declarations` declares no coverage and always runs. */
export const BUILTIN_CONTAINER_CELLS: readonly KitCell<BuiltinContainerCell, BuiltinCellContext>[] =
	[
		...CONTAINER_CONFORMANCE_CELLS.map((cell) =>
			cell.cell === 'localIndex'
				? {
						...cell,
						run: (ctx: BuiltinCellContext) =>
							isGridDescriptor(ctx.context.descriptor(ctx.kind))
								? driverOf(ctx.kind, ctx.profile, 'gridLocalIndex', 'a grid op')()
								: cell.run(ctx)
					}
				: cell
		),
		{
			cell: 'multiScope',
			coverage: ({ profile }) => profile.multiScope,
			run: ({ kind, profile }) =>
				driverOf(kind, profile, 'multiScope', 'an op spanning two scopes')()
		},
		{
			cell: 'declarations',
			run: ({ context, kind, profile }) => checkDeclarationSanity(context, kind, profile)
		}
	];

function driverOf(
	kind: AnyBlockKind,
	profile: BuiltinContainerProfile,
	driver: 'gridLocalIndex' | 'multiScope',
	op: string
): () => Promise<void> {
	const run = profile.drivers?.[driver];
	if (run) return run;
	const cell = driver === 'gridLocalIndex' ? 'localIndex' : 'multiScope';
	fail(
		`"${kind}" asserts ${cell}, but the kit drives ${op} only for the built-in kinds that own ` +
			`one, so declare it boundary (or exempt, when the kind owns no such op)`
	);
}

/* -------------------------------------------------------------------------- */
/*                            The declaration check                           */
/* -------------------------------------------------------------------------- */

/** Holds the kind to its declarations: an `unwrapRole` names implemented strategies, which the
 *  nested dispatcher indexes unguarded. */
export function checkDeclarationSanity(
	context: CheckContext,
	kind: AnyBlockKind,
	profile: ContainerConformanceProfile
): void {
	const descriptor = context.descriptor(kind);

	const role = unwrapRoleOf(kind);
	if (role) {
		assertIs(
			typeof firstChildUnwrapStrategies[role.firstChildBackspace],
			'function',
			`${kind} first-child unwrap strategy "${role.firstChildBackspace}" is implemented`
		);
		if (role.middleChildBackspace !== 'default-merge') {
			assertIs(
				typeof middleChildUnwrapStrategies[role.middleChildBackspace],
				'function',
				`${kind} middle-child unwrap strategy "${role.middleChildBackspace}" is implemented`
			);
		}
	}

	assert(
		descriptor.lines !== undefined || typeof descriptor.rebuildRaw === 'function',
		`${kind} declares its lines or a rebuildRaw`
	);
	const { source } = profile.deepNesting;
	assertLastLineChildHoldsIt(
		kind,
		subjectNode(context.parse(source), kind, 'first', 'deepNesting')
	);
	assertOwnLastLineHoldsIt(context, kind, source);
	assertWriterAgreesWithParse(context, kind, descriptor, source, 'deepNesting');
	assertBodyWrapMatchesParse(context, kind, descriptor);
	assertContentStartSpaceIsRebuilt(context, kind, descriptor);
}

/** The child `lastLineChild` names (or its contract's default) ends on the container's own last
 *  line, which the open last line's release walks down to. */
function assertLastLineChildHoldsIt(kind: AnyBlockKind, node: CstNode): void {
	const holder = childHoldingLastLine(node);
	if (holder < 0) return;
	const childLine = lastLine(node.children![holder].raw);
	assert(
		lastLine(node.raw).endsWith(childLine),
		`${kind} names child ${holder} as holding its last line, but that child's last line ` +
			`"${childLine}" is not the end of the container's "${lastLine(node.raw)}"`
	);
}

/** A -1 answer says the container's own bytes hold its last line, so giving that line's ending up
 *  there alone must survive a rebuild; a child that really holds it writes the ending back. */
function assertOwnLastLineHoldsIt(context: CheckContext, kind: AnyBlockKind, source: string): void {
	const node = subjectNode(context.parse(source), kind, 'first', 'deepNesting');
	if (childHoldingLastLine(node) >= 0) return;
	const doc: Document = { kind: 'document', prefix: '', children: [node], suffix: '' };
	keepOpenTail(doc, true, createSharingState(), context.grammar);
	const released = doc.children[0].raw;
	writeContainerRaw(doc.children[0], context.grammar);
	assertIs(
		doc.children[0].raw,
		released,
		`${kind} answers that its own bytes hold its last line, but a rebuild after that line ` +
			`gives its ending up writes the ending back`
	);
}

/** The content these checks write into a body child, distinctive enough that no fixture line
 *  ends in it by accident. */
const CONTENT_START_PROBE = 'probe';

/** `container.contentStartSpace` swallows the user's space, so a line that was empty and gains
 *  text must be written with the marker's space, or the keystroke is lost. */
function assertContentStartSpaceIsRebuilt(
	context: CheckContext,
	kind: AnyBlockKind,
	descriptor: BlockKindDescriptor
): void {
	if (descriptor.contentStartSpace !== 'complete-marker') return;
	const fixture = descriptor.samples?.[0];
	if (fixture === undefined) {
		fail(`${kind} declares container.contentStartSpace but carries no sample to probe`);
	}
	const doc = context.parse(fixture);
	const node = subjectNode(doc, kind, 'first', `${kind} sample`);
	assert(node.children?.length, `${kind} sample opens a "${kind}" with a body child`);

	// The last child, so a reserved title child (a heading, a summary) stays put: its own line
	// already carries the opener's space, and rebuilding over it would test the wrong line.
	const last = node.children[node.children.length - 1];
	const ending = trailingLineEnding(last.raw, documentLineEnding(doc));
	// Emptied first, the way a bare marker opens its container with an empty child.
	last.raw = ending;
	writeContainerRaw(node, context.grammar);
	last.raw = CONTENT_START_PROBE + ending;
	writeContainerRaw(node, context.grammar);

	const lines = splitLines(node.raw)
		.map((line) => line.text)
		.filter((text) => text.endsWith(CONTENT_START_PROBE));
	assertIs(lines.length, 1, `${kind} rebuild emits exactly one line for the probed body child`);
	const line = lines[0];
	assert(
		line.endsWith(` ${CONTENT_START_PROBE}`) && line.length > CONTENT_START_PROBE.length + 1,
		`${kind} declares container.contentStartSpace but its writer emits "${line}" for an ` +
			`empty body child given "${CONTENT_START_PROBE}": the consumed space only appears where ` +
			`the rebuild writes the marker's own space on a line that gains text`
	);
}

/** `container.bodyWrap` is tested, not trusted: the blank-line fix-up reads it to place each blank
 *  line beside a fence line, and a kind whose parse disagrees gains or loses a block on reload. */
function assertBodyWrapMatchesParse(
	context: CheckContext,
	kind: AnyBlockKind,
	descriptor: BlockKindDescriptor
): void {
	if (isGridDescriptor(descriptor)) return;
	const fixture = descriptor.samples?.[0];
	if (fixture === undefined) {
		fail(
			`${kind} declares no sample, so the bodyWrap probe cannot run — it asserts ` +
				`the declaration in both directions, so every non-grid container needs a fixture ` +
				`whose top level opens a "${kind}" carrying a body`
		);
	}
	// A kind with no recognizer of its own (listItem) is tested where the fixture nests it; a
	// directive kind's recognizer is the shared `:::`, which the opener registry does not list.
	const doc = context.parse(fixture);
	const opensAtTop = hasOwnOpener(kind) || isDirectiveKind(kind);
	const path = subjectPath(doc, kind, 'first', `${kind} sample`);
	assert(
		!opensAtTop || path.length === 1,
		`${kind} sample must open a "${kind}" at the top level — the bodyWrap probe ` +
			`rebuilds that node and reparses its bytes as a document of their own`
	);
	const node = nodeAtPath(doc, path);
	// A container whose body lives in metadata parses childless, so it has no wrap to test and
	// must declare none: the blank-line fix-up would trust a wrap the parse never performs.
	if (!node.children?.length) {
		assertIs(
			descriptor.bodyWrap?.afterOpenerLine,
			undefined,
			`${kind} parses childless (its body lives in metadata), so a blank line against its ` +
				`opener belongs to that body — drop the container.bodyWrap declaration`
		);
		return;
	}

	const expected = node.children.length;
	const ending = trailingLineEnding(node.raw, documentLineEnding(doc));
	node.innerPrefix = '';
	writeContainerRaw(node, context.grammar);
	const withoutPrefix = node.raw;
	node.innerPrefix = ending;
	writeContainerRaw(node, context.grammar);

	// A rebuild that ignores innerPrefix leaves the field inert, which is a non-wrapping kind.
	const peels =
		node.raw !== withoutPrefix &&
		findFirstOfKind(context.parse(node.raw), kind)?.children?.length === expected;
	assertIs(
		peels,
		descriptor.bodyWrap?.afterOpenerLine === true,
		`${kind} container.bodyWrap.afterOpenerLine agrees with what its parse does with a blank ` +
			`line against the opener`
	);

	// A closing fence line takes the blank line beside it, so a kind with one reloads a blank last
	// block as one block fewer. A list's children are its items, which hold no blank block.
	if (node.children[expected - 1].children !== undefined) return;
	node.innerPrefix = '';
	node.innerSuffix = '';
	node.children.push({ kind: 'paragraph', leadingTrivia: ending, raw: ending });
	writeContainerRaw(node, context.grammar);
	const keepsBlankTail =
		findFirstOfKind(context.parse(node.raw), kind)?.children?.length === expected + 1;
	assertIs(
		!keepsBlankTail,
		descriptor.bodyWrap?.beforeCloserLine === true,
		`${kind} container.bodyWrap.beforeCloserLine agrees with what its parse does with a blank ` +
			`line against the closer`
	);
}
