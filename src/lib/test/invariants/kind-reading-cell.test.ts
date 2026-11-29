// The unfinished-reading cell shown failing: `check` runs it over every block type's samples, and
// the built-in sweep over each built-in kind. The rows moved here from the setup-plugin kit.
import { describe, expect, it } from 'vitest';
import type { UnfinishedReading } from '#lib/schema/block-openers.js';
import { OPENER_PRIORITIES } from '#lib/schema/opener-priorities.js';
import { fenceReading, matchFenceInfo } from '#lib/core/parsers/fence-syntax.js';
import { scanFence } from '#lib/core/parsers/fenced-code.js';
import { fenceRawWrite, fenceShapeOfRaw } from '#lib/schema/fenced-code-raw.js';
import { defaultCheckContext } from '#lib/testing/check-context.js';
import { runKindCells } from '#lib/testing/kind-conformance.js';
import { testLeaf } from '#lib/test/harness/test-kinds.js';

const statusOf = (report: Awaited<ReturnType<typeof runKindCells>>, cell: string) =>
	report.cells.find((c) => c.cell === cell)?.status;

// ── A fence kind's reading ───────────────────────────────────────────────────

/** A plugin kind claiming ```demo fences, its opener declaring `reading` or nothing. */
function demoFence(name: string, reading?: UnfinishedReading) {
	const match = matchFenceInfo('demo');
	return testLeaf(name, (kind) => ({
		samples: ['```demo\nx\n```\n'],
		rawWrite: fenceRawWrite(fenceShapeOfRaw),
		opener: {
			priority: OPENER_PRIORITIES.fencedCode - 6,
			interruptsParagraph: (line) => match(line) !== null,
			readingNotFinal: reading,
			tryOpen(ctx) {
				const fence = match(ctx.line.text);
				if (!fence) return null;
				const scan = scanFence(ctx, fence);
				return {
					node: { kind, leadingTrivia: ctx.leadingTrivia, raw: scan.raw },
					consumed: scan.consumed
				};
			}
		}
	}));
}

// Miss-analysis: the cell reported a fence kind with no reading as exempt, so a plugin fence
// that omitted it lost the re-pairing below an edited opener without a red anywhere.
describe('kind conformance: a fence kind declares the fence reading', () => {
	it('fails a fence kind whose opener declares no readingNotFinal', async () => {
		await expect(runKindCells(defaultCheckContext, demoFence('demo-fence-bare'))).rejects.toThrow(
			/declares no readingNotFinal: declare fenceReading/
		);
	});

	it('asserts a fence kind declaring fenceReading', async () => {
		const report = await runKindCells(
			defaultCheckContext,
			demoFence('demo-fence-read', fenceReading)
		);
		expect(statusOf(report, 'unfinishedReading')).toBe('asserted');
	});
});

// ── A backing-out kind's closer ──────────────────────────────────────────────

/** A `@@`-bounded kind that, unclosed, backs out to a paragraph, as `$$` does; its reading names
 *  `closer` for the line that closes it. */
function backingOut(
	name: string,
	fence: string,
	closer: UnfinishedReading['closer'],
	waits: (rest: string[]) => boolean = () => true
) {
	const awaitsCloser = (raw: string) => {
		const [opener, ...rest] = raw.split('\n');
		return opener === fence && !rest.includes(fence) && waits(rest);
	};
	const reading: UnfinishedReading = closer
		? { notFinal: awaitsCloser, mayClose: (line: string) => line === fence, closer }
		: { notFinal: awaitsCloser, closer: null };
	return testLeaf(name, (kind) => ({
		samples: [`${fence}\nx\n${fence}\n`],
		opener: {
			priority: OPENER_PRIORITIES.fencedCode + 7,
			interruptsParagraph: (line) => line === fence,
			readingNotFinal: reading,
			tryOpen(ctx) {
				if (ctx.line.text !== fence) return null;
				let close = ctx.index + 1;
				while (close < ctx.end && ctx.lines[close].text !== fence) close++;
				if (close >= ctx.end) return null;
				const raw = ctx.lines
					.slice(ctx.index, close + 1)
					.map((line) => line.raw)
					.join('');
				return {
					node: { kind, leadingTrivia: ctx.leadingTrivia, raw },
					consumed: close + 1 - ctx.index
				};
			}
		}
	}));
}

// Miss-analysis: the cell asked only `mayClose` of a backing-out opener, so a reading with no
// closer let an opener typed on its own line take in every block below it.
describe('kind conformance: a backing-out kind names its closer', () => {
	it('fails a backing-out kind whose reading declares no closer', async () => {
		await expect(
			runKindCells(defaultCheckContext, backingOut('bare-closer', '@@1', null))
		).rejects.toThrow(/declares no closer/);
	});

	it('fails a closer that leaves the fixture open', async () => {
		await expect(
			runKindCells(
				defaultCheckContext,
				backingOut('wrong-closer', '@@2', () => '@@')
			)
		).rejects.toThrow(/doesn't close its fixture/);
	});

	it('asserts a closer that closes the fixture', async () => {
		const report = await runKindCells(
			defaultCheckContext,
			backingOut('own-closer', '@@3', () => '@@3')
		);
		expect(statusOf(report, 'unfinishedReading')).toBe('asserted');
	});

	// Miss-analysis: the cell asked `notFinal` of the fixture less its last line and nothing
	// shorter, so a reading that calls a lone opener final and its body waiting passed.
	it('fails a reading that says final and then, with more lines, not final', async () => {
		const flips = backingOut(
			'flips',
			'@@4',
			() => '@@4',
			(rest) => rest.length > 1
		);
		await expect(runKindCells(defaultCheckContext, flips)).rejects.toThrow(
			/once final it has to stay final/
		);
	});
});

// ── A kind no line closes ────────────────────────────────────────────────────

/** A `%%name` line that takes a `<<` to `>>` body from the lines under it and stands alone where
 *  the body never closes, so its reading names no closing line and says what its wait crosses. */
function bodyTaker(
	name: string,
	crosses: ((line: string) => boolean) | undefined,
	takes: (line: string) => boolean = crosses ?? (() => true),
	waits?: (raw: string) => boolean
) {
	const opens = (line: string) => line.startsWith(`%%${name}`);
	const bodyEnd = (lines: readonly string[]): number | 'open' | 'none' => {
		if (lines.length === 1) return 'open';
		if (!lines[1].startsWith('<<')) return 'none';
		for (let i = 1; i < lines.length; i++) {
			if (i > 1 && (lines[i].trim() === '' || !takes(lines[i]))) return 'none';
			if (lines[i].endsWith('>>')) return i;
		}
		return 'open';
	};
	return testLeaf(name, (kind) => ({
		samples: [`%%${name}\n<<b\ntext\nend>>\n`],
		opener: {
			priority: OPENER_PRIORITIES.fencedCode + 8,
			interruptsParagraph: opens,
			readingNotFinal: {
				notFinal: (raw) => {
					const lines = raw.replace(/\n$/, '').split('\n');
					return waits ? waits(raw) : opens(lines[0]) && bodyEnd(lines) === 'open';
				},
				closer: null,
				crosses
			},
			tryOpen(ctx) {
				if (!opens(ctx.line.text)) return null;
				const end = bodyEnd(ctx.lines.slice(ctx.index, ctx.end).map((line) => line.text));
				const consumed = typeof end === 'number' ? end + 1 : 1;
				const raw = ctx.lines
					.slice(ctx.index, ctx.index + consumed)
					.map((line) => line.raw)
					.join('');
				return { node: { kind, leadingTrivia: ctx.leadingTrivia, raw }, consumed };
			}
		}
	}));
}

// Miss-analysis: the cell took every waiting reading for one a line closes, so a reading with
// `closer: null`, the shape a link definition has, could not pass and nothing held its `crosses`.
describe('kind conformance: a kind no line closes says what its wait crosses', () => {
	it('asserts a reading whose wait crosses every line of its fixture', async () => {
		const report = await runKindCells(
			defaultCheckContext,
			bodyTaker('takes', (line) => !line.startsWith('!!'))
		);
		expect(statusOf(report, 'unfinishedReading')).toBe('asserted');
	});

	it('fails a reading whose `crosses` refuses a line of its own fixture', async () => {
		const refuses = bodyTaker(
			'refuses',
			(line) => line !== 'text',
			() => true
		);
		await expect(runKindCells(defaultCheckContext, refuses)).rejects.toThrow(
			/crosses refuses "text"/
		);
	});

	// Miss-analysis: a reading written for the block's own bytes says final for the fixture less
	// its last line, so the cell saw nothing waiting and called the kind exempt.
	it.each([
		['its own bytes alone', (raw: string) => raw.trim() === '%%own', /first 2 lines/],
		[
			'a body that has started',
			(raw: string) => raw.includes('<<') && !raw.includes('>>'),
			/first line/
		]
	])('fails a `notFinal` written for %s', async (_name, waits, message) => {
		const taker = bodyTaker('own', undefined, () => true, waits);
		await expect(runKindCells(defaultCheckContext, taker)).rejects.toThrow(message);
	});

	it('asserts a reading that leaves `crosses` out, whose wait runs to the blank line', async () => {
		const report = await runKindCells(defaultCheckContext, bodyTaker('bare', undefined));
		expect(statusOf(report, 'unfinishedReading')).toBe('asserted');
	});
});
