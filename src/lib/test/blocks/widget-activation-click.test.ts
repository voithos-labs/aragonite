// @vitest-environment jsdom
// A click on a widget is the widget's to act on or the editor's to show the source for, never both
// and never neither, for every host gesture, mode and Ctrl state, with or without a claim.
// Miss-analysis: the editor's click check read the policy and the widget's check didn't, and no
// test mounted a widget through the editor's own pool to ask it under a plain-click host.
import { describe, it, expect } from 'vitest';
import { createViewWidgetPool } from '#lib/components/blocks/widget-portal.js';
import { createWidgetInteraction } from '#lib/components/blocks/text/widget-interaction.js';
import { bindActivationClick, createPressTracker, type LinkClick } from '#lib/activation-click.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { fixtureReading, useFixturePlugins } from '#lib/test/harness/fixture-grammar.js';
import { PERCENT_WIDGET, percentWidget } from '#lib/test/harness/percent-widget.js';
import type { Editor } from '#lib/schema/plugin-unit.js';
import { settleEditor } from '#lib/test/harness/settle.js';
import { ACTIVATION_CLICK_CASES } from '#lib/test/harness/activation-click-cases.js';
import {
	installMathInline,
	mountWidgetBlock,
	widgetInteractionDeps
} from './text/math-widget-fixture';

installMathInline();

const SOURCE = 'one %%w%% two';

// Set by the widget's `follow`, which the editor runs on a click it gives the widget.
let followed = false;

/** A `%%…%%` widget that shows its source on a click, or follows it when it claims the click. */
function registerClickWidget(claimsActivationClick: boolean): string {
	useFixturePlugins([
		claimsActivationClick
			? percentWidget({
					widget: { delete: 'whole', arrows: 'into', click: 'follow' },
					follow: () => void (followed = true)
				})
			: percentWidget()
	]);
	return PERCENT_WIDGET;
}

/** Whether the widget, mounted through the editor's pool in `mountMode`, follows a click made in
 *  `mode`. */
function widgetActs(
	kind: string,
	linkClick: LinkClick,
	mode: PresentationMode,
	modified: boolean,
	detail = 1,
	mountMode: PresentationMode = mode
): boolean {
	let current = mountMode;
	const reading = fixtureReading({ mode: () => current });
	const pool = createViewWidgetPool({
		reportError: (error) => {
			throw error;
		},
		getTheme: () => 'light',
		reading,
		activationClick: bindActivationClick(reading.mode, () => linkClick, createPressTracker()),
		own: {
			editorFor: () => ({}) as Editor,
			byteAt: () => -1,
			keys: () => {
				throw new Error('no document read in a fixture');
			}
		}
	});
	const start = SOURCE.indexOf('%%');
	followed = false;
	pool.beginPass();
	const node = { kind, start, end: start + 5, data: 'w' };
	const shell = pool.acquire(kind as never, node as never, '%%w%%')!;
	pool.sweep();
	current = mode;
	shell.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: modified, detail }));
	pool.dispose();
	return followed;
}

function mountInteraction(kind: string, linkClick: LinkClick, mode: PresentationMode) {
	const { el, node, widgets, inlineWidgets } = mountWidgetBlock(SOURCE, kind);
	widgets[0].getBoundingClientRect = () =>
		({ left: 10, right: 30, top: 0, bottom: 10, width: 20, height: 10, x: 10, y: 0 }) as DOMRect;
	const reading = fixtureReading({}, mode);
	const interaction = createWidgetInteraction(
		widgetInteractionDeps(
			{ node, el },
			{
				reading,
				activationClick: bindActivationClick(reading.mode, () => linkClick, createPressTracker()),
				setPendingCursor: () => {},
				ownsRange: () => false,
				getPendingClickPoint: () => null
			}
		)
	);
	return { el, interaction, inline: inlineWidgets[0] };
}

/** Whether the editor's click on the widget showed its source. */
async function editorShowsSource(
	kind: string,
	linkClick: LinkClick,
	mode: PresentationMode,
	modified: boolean,
	detail: number
): Promise<boolean> {
	const { interaction } = mountInteraction(kind, linkClick, mode);
	interaction.notePress({ clientX: 20, clientY: 5, button: 0 });
	interaction.snapClickToWidgetEdge({
		click: { ctrlKey: modified, metaKey: false, detail },
		clickCount: detail
	});
	await settleEditor();
	return interaction.isRevealing();
}

describe('a click on a widget goes to exactly one of the widget and the editor', () => {
	for (const { name, linkClick, mode, modified, detail, follows } of ACTIVATION_CLICK_CASES) {
		for (const claims of [true, false]) {
			it(`${claims ? 'claiming' : 'plain'} widget, ${name}`, async () => {
				const kind = registerClickWidget(claims);
				const acts = claims && follows;

				expect(widgetActs(kind, linkClick, mode, modified, detail)).toBe(acts);
				// Reading mode shows no source at all, so there the widget alone answers.
				expect(await editorShowsSource(kind, linkClick, mode, modified, detail)).toBe(
					mode !== 'reading' && !acts
				);
			});
		}
	}
});

describe('a pooled widget', () => {
	it('answers in the mode of the click, not the mode it mounted in', () => {
		const kind = registerClickWidget(true);

		expect(widgetActs(kind, 'modifier', 'reading', false, 1, 'live')).toBe(true);
		expect(widgetActs(kind, 'modifier', 'live', false, 1, 'reading')).toBe(false);
	});
});

describe('a widget that follows on a plain click', () => {
	it('still shows its source to a caret arrowing in from an edge', async () => {
		const kind = registerClickWidget(true);
		const { el, interaction, inline } = mountInteraction(kind, 'plain', 'live');

		interaction.enterWidget(inline, true);
		await settleEditor();

		expect(interaction.isRevealing()).toBe(true);
		expect(el.childNodes[1].textContent).toBe('%%w%%');
	});
});
