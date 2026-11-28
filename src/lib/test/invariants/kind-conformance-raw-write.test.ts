// The kind kit's raw-write cell: a kind that declares `rawWrite` has its rule driven
// through truncating writes over its fixture, and a kind without one must survive its closer's cut.
// Miss-analysis: the cell exempted every ruleless kind, so a fence losing its closer passed the kit.
import type { PluginBlockKind } from '#lib/core/nodes.js';
import { defaultCheckContext } from '#lib/testing/check-context.js';
import { describe, it, expect, beforeEach } from 'vitest';
import {
	declaredPluginKind,
	matchFenceClose,
	matchFenceOpen,
	OPENER_PRIORITIES
} from '#lib/plugin.js';
import { getBlockKindDescriptor } from '#lib/schema/block-kind-descriptor.js';
import { fencedCodeWrite } from '#lib/schema/fenced-code-raw.js';
import type { WriteRule } from '#lib/schema/block-kind-descriptor.js';
import {
	checkLeafRawWrite,
	runKindCells,
	type KindConformanceReport
} from '#lib/testing/kind-conformance.js';
import { registerMathBlock, MATH_BLOCK, MATH_FENCE } from '#lib/test/harness/registered-math.js';
import { registerMermaidKind, MERMAID } from '#lib/test/harness/diagram-kind.js';
import type { AnyBlockKind } from '#lib/core/nodes.js';
import { testLeaf } from '#lib/test/harness/test-kinds.js';
import { testView } from '#lib/test/harness/test-view.js';

const rawWriteStatus = (report: KindConformanceReport) =>
	report.cells.find((c) => c.cell === 'rawWrite')?.status;

beforeEach(() => {
	registerMathBlock(testView());
	registerMermaidKind(testView());
});

describe('kind conformance: the raw-write cell', () => {
	it.each([
		(): AnyBlockKind => 'fencedCode',
		() => declaredPluginKind(MATH_BLOCK),
		() => declaredPluginKind(MATH_FENCE),
		() => MERMAID as PluginBlockKind
	])('asserts for a declaring kind (%#)', async (kindOf) => {
		const report = await runKindCells(defaultCheckContext, kindOf());
		expect(rawWriteStatus(report)).toBe('asserted');
	});

	it('asserts the closer cut for a kind that declares no rule', async () => {
		const report = await runKindCells(defaultCheckContext, 'paragraph');
		expect(rawWriteStatus(report)).toBe('asserted');
	});

	// A declarer the kit has no fixture to write over is recorded, never reported green.
	it('is boundary for a declaring kind with no top-level fixture', async () => {
		const report = await runKindCells(defaultCheckContext, 'tableCell');
		expect(rawWriteStatus(report)).toBe('boundary');
	});
});

// A fenced leaf whose raw is its own lines and which declares no rule: cutting its closer leaves an
// unterminated fence that reads every block below it as its body.
function registerRulelessFence(): AnyBlockKind {
	const kind = testLeaf('ruleless-fence', (kind) => ({
		opener: {
			priority: OPENER_PRIORITIES.fencedCode - 5,
			interruptsParagraph: false,
			tryOpen(ctx) {
				const fence = matchFenceOpen(ctx.line.text);
				if (!fence || fence.info !== 'ruleless') return null;
				let end = ctx.index + 1;
				while (end < ctx.end && !matchFenceClose(ctx.lines[end].text, fence.marker, fence.length)) {
					end++;
				}
				end = Math.min(end + 1, ctx.end);
				const raw = ctx.lines
					.slice(ctx.index, end)
					.map((line) => line.raw)
					.join('');
				const node = { kind, leadingTrivia: ctx.leadingTrivia, raw, children: [] };
				return { node, consumed: end - ctx.index };
			}
		},
		editable: false,
		samples: ['```ruleless\nbody\n```\n']
	}));
	return kind;
}

describe('kind conformance: the raw-write cell fails a kind that needs a rule and has none', () => {
	it('fails a fenced kind whose closing line cut swallows the next block', async () => {
		const kind = registerRulelessFence();
		await expect(runKindCells(defaultCheckContext, kind)).rejects.toThrow(
			/rawWrite: .*the closing line cut .*swallows the next block/
		);
	});
});

describe('kind conformance: the raw-write cell fails a broken rule', () => {
	const fixture = getBlockKindDescriptor('fencedCode').samples![0];
	const keepsOffsets = (normalize: WriteRule['normalize']): WriteRule => ({
		normalize,
		mapOffset: (_raw, offset) => offset
	});

	it('fails a rule that drops the closer', () => {
		const dropsCloser = keepsOffsets((raw, ctx) =>
			fencedCodeWrite.normalize(raw, ctx).replace(/```\n$/, '')
		);
		expect(() =>
			checkLeafRawWrite(defaultCheckContext, 'fencedCode', fixture, dropsCloser)
		).toThrow(/the closing line cut/);
	});

	// Miss-analysis (GH #768): the cell held the next block its own after every write, so a rule that
	// deleted the closer a first line cut stranded passed it.
	it('fails a rule that deletes a stranded closer', () => {
		const dropsStranded = keepsOffsets((raw, ctx) => {
			const legal = fencedCodeWrite.normalize(raw, ctx);
			return legal.startsWith('```') ? legal : legal.replace(/```\n$/, '');
		});
		expect(() =>
			checkLeafRawWrite(defaultCheckContext, 'fencedCode', fixture, dropsStranded)
		).toThrow(/the first line cut .*deleted bytes the write left alone, from "```\\n" on/);
	});

	it('fails a rule that repairs nothing', () => {
		expect(() =>
			checkLeafRawWrite(
				defaultCheckContext,
				'fencedCode',
				fixture,
				keepsOffsets((raw) => raw)
			)
		).toThrow(/the closing line cut/);
	});

	it('fails a rule that is not idempotent', () => {
		const grows = keepsOffsets((raw) => raw + 'x');
		expect(() => checkLeafRawWrite(defaultCheckContext, 'fencedCode', fixture, grows)).toThrow(
			/idempotent/
		);
	});

	it('fails a caret map that moves an offset the rule left alone', () => {
		const drifts: WriteRule = { ...fencedCodeWrite, mapOffset: (_raw, offset) => offset + 1 };
		expect(() => checkLeafRawWrite(defaultCheckContext, 'fencedCode', fixture, drifts)).toThrow(
			/at 0 .* stays/
		);
	});

	it('fails a caret map that ignores the bytes the rule inserted before an offset', () => {
		const indents = keepsOffsets((raw) => (raw.startsWith(' ') ? raw : ' ' + raw));
		expect(() => checkLeafRawWrite(defaultCheckContext, 'fencedCode', fixture, indents)).toThrow(
			/at 1 .* moves by what the rule changed/
		);
	});
});
