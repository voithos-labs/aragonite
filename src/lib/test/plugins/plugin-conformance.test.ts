// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { activateDirectives, definePlugin, type EditorPlugin } from '#lib/plugin.js';
import { configureEditorEnv, resetEditorEnv, runPluginConformance } from '#lib/testing.js';
import { devWarn } from '#lib/dev-checks.js';
import type { PluginBlockKind } from '#lib/core/nodes.js';
import type { OpenContext } from '#lib/schema/block-openers.js';
import { testLeaf, type TestKindFields } from '#lib/test/harness/test-kinds.js';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';

// A leaf the installing plugin declares, so the kit finds it among the plugin's kinds.
const declaredLeaf = (name: string, over: TestKindFields) =>
	testLeaf(declarePluginKind(name), over);
import { testView } from '#lib/test/harness/test-view.js';
import { registerCalloutKind, CALLOUT } from '../../../routes/test/plugins/callout/callout-kind';
import { GLYPH_KIND, GLYPH_PRIORITY, glyphPlugin } from '#lib/test/harness/glyph-plugin.js';
import type { LegacyRow } from '#lib/testing/plugin-conformance.js';
import { KIND_CELL_CONTRACTS } from '#lib/testing/cell-contracts.js';

/** A one-line leaf opened by `marker`; with `toEnd`, it reads on to the document's end instead,
 *  so cutting its closing line swallows the block below. */
function markerLeaf(marker: string, toEnd = false) {
	return (kind: PluginBlockKind) => ({
		samples: [toEnd ? `${marker} a\nbody\n` : `${marker} hello\n`],
		opener: {
			priority: 25,
			interruptsParagraph: false as const,
			tryOpen: (ctx: OpenContext) => {
				if (!ctx.line.text.startsWith(marker)) return null;
				const lines = ctx.lines.slice(ctx.index, toEnd ? ctx.end : ctx.index + 1);
				const raw = lines.map((line) => line.raw).join('');
				return { node: { kind, leadingTrivia: ctx.leadingTrivia, raw }, consumed: lines.length };
			}
		}
	});
}

const plugin = (name: string, setup: () => void): EditorPlugin => definePlugin({ name, setup });

afterEach(() => resetEditorEnv());

describe('runPluginConformance', () => {
	it('checks every block kind the suite plugins declare, and nothing else', async () => {
		const pair = plugin('pair', () => {
			declaredLeaf('pair-a', markerLeaf('%%a'));
			declaredLeaf('pair-b', markerLeaf('%%b'));
		});
		const report = await runPluginConformance({ plugins: [pair] });
		expect(report.plugins).toEqual(['pair']);
		expect(report.kinds.map((k) => k.kind)).toEqual(['pair-a', 'pair-b']);
	});

	// Miss-analysis: the run passed a value straight through, checking nothing of it, and no row
	// sent its author to the check that reads one.
	it('fails a plugin value, naming check', async () => {
		const value = definePlugin({
			name: 'unit-value',
			version: '1.0.0',
			editor: '*',
			contributes: () => ({})
		});
		const pair = plugin('pair', () => declaredLeaf('pair-a', markerLeaf('%%a')));
		await expect(runPluginConformance({ plugins: [value, pair] })).rejects.toThrow(
			'"unit-value" is a plugin value: check it with check(plugin) from @voithos-labs/aragonite/testing'
		);
	});

	it("leaves out the editor's own kinds a plugin's setup switches on", async () => {
		const directives = plugin('directive-user', () => activateDirectives());
		expect((await runPluginConformance({ plugins: [directives] })).kinds).toEqual([]);
	});

	it('names the kind, the cell and the contract a failure breaks', async () => {
		const swallows = plugin('swallows', () => {
			declaredLeaf('swallow', markerLeaf('%%s', true));
		});
		const run = runPluginConformance({ plugins: [swallows] });
		await expect(run).rejects.toThrow(/plugin conformance failed for "swallows"/);
		await expect(runPluginConformance({ plugins: [swallows] })).rejects.toThrow(
			/kind conformance failed for "swallow"[\s\S]*rawWrite: [\s\S]*breaks: any bytes written into your block leave the blocks around it alone \(plugin-testing\.md#the-kind-checkup-runkindconformance\)/
		);
	});

	// The bin and the listing read rows, not this message, so a failure carries them.
	it('carries every cell as a row on a failure, the failed one among them', async () => {
		const swallows = plugin('swallows-recorded', () => {
			declaredLeaf('swallow-recorded', markerLeaf('%%s', true));
		});
		const failure = await runPluginConformance({ plugins: [swallows] }).then(
			() => null,
			(error: Error & { rows: LegacyRow[]; warnings: unknown[] }) => error
		);
		const rows = failure!.rows.filter((row) => row.subject === 'swallow-recorded');
		expect(rows.map((row) => row.check)).toEqual(Object.keys(KIND_CELL_CONTRACTS));
		expect(rows.find((row) => row.check === 'rawWrite')?.status).toBe('failed');
		expect(rows.find((row) => row.check === 'focus')?.status).toBe('unchecked');
		expect(failure!.warnings).toEqual([]);
	});

	it('fails a container kind the suite gives no profile', async () => {
		const callout = plugin('callout-unprofiled', () => registerCalloutKind(testView()));
		await expect(runPluginConformance({ plugins: [callout] })).rejects.toThrow(
			`container kind "${CALLOUT}" has no profile in the suite's containers`
		);
	});

	it('fails a container profile naming a kind the plugins never declared', async () => {
		const pair = plugin('pair-stale', () => declaredLeaf('stale-a', markerLeaf('%%a')));
		const profile = {} as never;
		await expect(
			runPluginConformance({ plugins: [pair], containers: { ghost: profile } })
		).rejects.toThrow('containers names "ghost", which these plugins declare no container as');
	});

	it('fails an inline kind the suite gives no profile', async () => {
		await expect(runPluginConformance({ plugins: [glyphPlugin()] })).rejects.toThrow(
			`inline kind "${GLYPH_KIND}" has no profile in the suite's inline`
		);
	});

	it('fails an inline profile naming a kind the plugins never declared', async () => {
		const pair = plugin('pair-inline-stale', () =>
			declaredLeaf('inline-stale-a', markerLeaf('%%a'))
		);
		const profile = { trigger: '~', priority: 110, kind: 'ghost', fixtures: ['~x~'] } as never;
		await expect(runPluginConformance({ plugins: [pair], inline: [profile] })).rejects.toThrow(
			`inline names kind "ghost", which these plugins don't declare`
		);
	});

	it('runs an inline profile that names its kind before the kind exists', async () => {
		const report = await runPluginConformance({
			plugins: [glyphPlugin()],
			inline: [
				{
					trigger: ':',
					priority: GLYPH_PRIORITY,
					kind: GLYPH_KIND,
					fixtures: [':smile:'],
					overlapFixtures: ['meet at 10:30'],
					overlapDecline: { mode: 'assert' },
					widget: { mode: 'assert' },
					editingPolicy: { mode: 'assert' },
					imageClaim: { mode: 'exempt', reason: 'the rung builds only its own inline kind' }
				}
			]
		});
		expect(report.inline.map((r) => r.cells.every((c) => c.status !== 'boundary'))).toEqual([true]);
	});

	it('fails on a dev warning raised while the plugin installs', async () => {
		const noisy = plugin('noisy', () => devWarn('noisy-tag', 'something the author should see'));
		const failure = (await runPluginConformance({ plugins: [noisy] }).catch(
			(error: unknown) => error
		)) as Error & { rows: LegacyRow[] };
		expect(failure.message).toContain('dev warning [noisy-tag]: something the author should see');
		expect(failure.rows).toEqual([
			{
				of: 'plugin',
				subject: 'noisy',
				check: 'install',
				status: 'failed',
				detail: 'raised a dev warning while installing'
			}
		]);
	});

	it('refuses to run with dev checks off, since a warning would pass unseen', async () => {
		configureEditorEnv({ isDev: false });
		const quiet = plugin('quiet', () => devWarn('quiet-tag', 'never heard'));
		await expect(runPluginConformance({ plugins: [quiet] })).rejects.toThrow('dev checks are off');
	});

	it('passes a plugin that declares no kind, its install the one row', async () => {
		const empty = plugin('empty-kinds', () => {});
		expect(await runPluginConformance({ plugins: [empty] })).toEqual({
			plugins: ['empty-kinds'],
			kinds: [],
			containers: [],
			inline: [],
			rows: [
				{
					of: 'plugin',
					subject: 'empty-kinds',
					check: 'install',
					status: 'passed',
					detail: 'installs'
				}
			]
		});
	});
});
