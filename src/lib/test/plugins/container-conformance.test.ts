import { defaultCheckContext } from '#lib/testing/check-context.js';
import { describe, it, expect, beforeEach } from 'vitest';
import {
	augmentBlockKind,
	declarePluginKind,
	declaredPluginKind,
	registerBlockKind
} from '#lib/plugin.js';
import { runContainerConformance, type ContainerConformanceProfile } from '#lib/testing.js';
import { checkDeclarationSanity } from '#lib/testing/container-conformance.js';
import { registerDetailsPageWide, DETAILS } from '#lib/test/harness/registered-details.js';
import { registerGithubAlert } from '#lib/test/harness/registered-admonitions.js';
import { GITHUB_ALERT } from '#lib/test/harness/registered-admonitions.js';
import { registerFootnoteDefinition } from '#lib/test/harness/registered-footnotes.js';
import { FOOTNOTE_DEF_KIND } from '#lib/test/harness/registered-footnotes.js';
import { openerRecords } from '#lib/schema/block-kind-descriptor.js';
import { todayAlertWriter } from '../schema/container-writer/today-writers';
import type { AnyBlockKind } from '#lib/core/nodes.js';
import { testView } from '#lib/test/harness/test-view.js';

// The container conformance kit pointed at real plugin containers, which opt in with a profile,
// unlike the built-in sweep (`test/invariants/container-conformance.test.ts`) over the registry.

const DETAILS_KIND = () => declaredPluginKind(DETAILS);

// `<details>` > `<details>` (child 1) > [summary, para, para]: the container inside itself.
const NESTED_DETAILS =
	'<details open>\n<summary>O</summary>\n\n<details open>\n<summary>S</summary>\n\nA\n\nB\n\n</details>\n\n</details>\n';

const NO_MULTI_SCOPE_OP =
	'the details container owns no ≥2-scope author op — its inner ops ' +
	'(split/merge/delete) are single-scope, like the blockquote';

const detailsProfile: ContainerConformanceProfile = {
	deepNesting: { source: NESTED_DETAILS, leafPath: [0, 1, 1] },
	localIndexFixture: { source: NESTED_DETAILS, containerChain: [0, 1], targetChild: 2 },
	focusSource: '<details open>\n<summary>S</summary>\n\nA\n\nB\n\n</details>\n',
	terminatorCollisionFixture: {
		source: '<details>\n<summary>T</summary>\n\nbody\n\n</details>\n',
		bodyRaw: '</details>\n'
	},
	localIndex: { mode: 'assert' },
	ancestry: { mode: 'assert' },
	multiScope: { mode: 'exempt', reason: NO_MULTI_SCOPE_OP },
	focusBubble: { mode: 'assert' },
	terminatorCollision: { mode: 'assert' }
};

describe('G4.3 conformance kit: plugin containers', () => {
	beforeEach(() => registerDetailsPageWide());

	// An HTML opener, not a `:::` directive.
	it('runs the whole kit over the details container', async () => {
		const report = await runContainerConformance(DETAILS_KIND(), detailsProfile);

		expect(report.kind).toBe(DETAILS);
		expect(report.cells.filter((c) => c.status === 'asserted').map((c) => c.cell)).toEqual([
			'localIndex',
			'ancestry',
			'focusBubble',
			'terminatorCollision',
			'titleRow',
			'openerLine',
			'copyMarkers',
			'declarations'
		]);
	});

	// A quote-shaped alert's last child holds its last line, so a -1 answer leaves that child's
	// ending behind when the file loses its final line break.
	it('fails declaration sanity when lastLineChild answers -1 for a child’s line', () => {
		registerGithubAlert(testView());
		const alert = declaredPluginKind(GITHUB_ALERT);
		augmentBlockKind(alert, { container: { lastLineChild: () => -1 } });

		expect(() =>
			checkDeclarationSanity(defaultCheckContext, alert, {
				...detailsProfile,
				deepNesting: { source: '> [!NOTE]\n> a\n>\n> b\n', leafPath: [0, 1] }
			})
		).toThrow(/githubAlert answers that its own bytes hold its last line/);
	});
});

// Miss-analysis: every profile spelled its fixture the way the kind's rebuild writes it, so a
// rebuild respelling every line of the container on each edit passed the kit.
describe('the kit holds an edit to the lines it changed', () => {
	beforeEach(() => {
		registerGithubAlert(testView());
		registerFootnoteDefinition(testView());
	});

	it.each([
		{ kind: GITHUB_ALERT, source: '> [!NOTE]\n>a\n>\n>  b\n' },
		{ kind: FOOTNOTE_DEF_KIND, source: '[^1]:a\n\n     b\n' }
	])('passes the bundled $kind spelled as its author wrote it', ({ kind, source }) => {
		expect(() =>
			checkDeclarationSanity(defaultCheckContext, declaredPluginKind(kind), {
				...detailsProfile,
				deepNesting: { source, leafPath: [0, 0] }
			})
		).not.toThrow();
	});

	// Miss-analysis: the edit doubled the last child, so a tail compared against the copy hid one
	// respelled line above it.
	it.each([
		{
			name: 'every line',
			respell: (raw: string) => raw.replace(/^>(?! |\[)/gm, '> '),
			source: '> [!NOTE]\n>a\n>\n>b\n'
		},
		{
			name: 'one line above the edited child',
			respell: (raw: string) => raw.replace('>a\n', '> a\n'),
			source: '> [!NOTE]\n>a\n>\n>  b\n'
		}
	])('fails a rebuild that respells $name an edit left alone', ({ name, respell, source }) => {
		const kind = respellingAlert(`respelling-${name.replaceAll(' ', '-')}`, respell);

		expect(() =>
			checkDeclarationSanity(defaultCheckContext, kind, {
				...detailsProfile,
				deepNesting: { source, leafPath: [0, 0] }
			})
		).toThrow(/rewrote lines outside the child it was told changed/);
	});
});

/** The alert's opener under a kind written by a rebuild of its own, one that respells
 *  lines once an edit has run: the bug the kit's untouched-lines row is there to catch. */
function respellingAlert(name: string, respell: (raw: string) => string): AnyBlockKind {
	const alert = declaredPluginKind(GITHUB_ALERT);
	const opener = openerRecords().find((record) => record.key === alert)!.value;
	const kind = declarePluginKind(name);
	registerBlockKind(kind, {
		view: testView(),
		gapEdges: 'none',
		mergeRole: 'container',
		editable: true,
		supportsInline: false,
		opener: {
			...opener,
			priority: opener.priority - 0.5,
			tryOpen(ctx) {
				const read = opener.tryOpen(ctx);
				if (read) read.node.kind = kind;
				return read;
			}
		},
		container: {
			contract: 'strip',
			// Keeps the bytes it parsed, so only the edit row can see the respell.
			rebuildRaw: (node, changed) => {
				const written = todayAlertWriter(node, changed);
				if (changed) node.raw = respell(node.raw);
				return written;
			}
		}
	});
	return kind;
}
