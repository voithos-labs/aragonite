// @vitest-environment jsdom
// The navigation branches, live in reading mode because nothing they do is an edit. Which end a key
// moves from is invisible if only one direction is tested: a plain Left collapses to the start and
// Right to the end, a plain Up or Down collapses and moves a line from the moving end, and a
// shifted arrow moves the moving end. The line a key lands on is the browser suites'.
// Miss-analysis: every row here made its range forward, where the start and the moving end of an
// Up sit in one block, so the collapse to the start passed for a key that moves from the end.
import { describe, it, expect } from 'vitest';
import { makeKeydownEnv, press } from './keydown-env';

const SOURCE = 'alpha\n\nbeta\n\ngamma\n';

function envAcrossFirstTwo(presentationMode?: 'reading') {
	const env = makeKeydownEnv(SOURCE, presentationMode ? { presentationMode } : {});
	env.selection.enterCrossBlock({ path: [0], offset: 1 }, { path: [1], offset: 2 });
	return env;
}

// Ctrl and Cmd collapse to one Mod (as `reservedChords()` exports it), so both forms must work.
// Miss-analysis: GH #69; e2e presses `ControlOrMeta`, Meta only on macOS, and no runner is macOS.
const DOC_EDGE_CHORDS = [
	['Ctrl', { ctrlKey: true, shiftKey: true }],
	['Cmd', { metaKey: true, shiftKey: true }]
] as const;

describe('cross-block keydown: collapse', () => {
	it('ArrowLeft collapses to the range start', async () => {
		const env = envAcrossFirstTwo();

		expect(await env.keydown.handleKeyDown(press('ArrowLeft'))).toBe(true);

		expect(env.selection.ownsRange).toBe(false);
		expect(env.revealed.at(-1)).toEqual([0]);
	});

	it('ArrowRight collapses to the range end', async () => {
		const env = envAcrossFirstTwo();

		expect(await env.keydown.handleKeyDown(press('ArrowRight'))).toBe(true);

		expect(env.selection.ownsRange).toBe(false);
		expect(env.revealed.at(-1)).toEqual([1]);
	});

	// Each range runs over all three blocks, so the moving end and the end the key faces differ.
	for (const [key, anchor, focus, lands] of [
		['ArrowDown', [2], [0], [1]],
		['ArrowUp', [0], [2], [1]]
	] as const) {
		it(`${key} collapses and moves a line from the moving end`, async () => {
			const env = makeKeydownEnv(SOURCE);
			env.selection.enterCrossBlock(
				{ path: [...anchor], offset: 1 },
				{ path: [...focus], offset: 2 }
			);

			expect(await env.keydown.handleKeyDown(press(key))).toBe(true);

			expect(env.selection.ownsRange).toBe(false);
			expect(env.revealed.at(-1)).toEqual(lands);
			expect(env.rootFocus.moveFocus).not.toHaveBeenCalled();
		});
	}

	for (const [key, focus, past, from] of [
		['ArrowDown', { path: [2], offset: 2 }, 3, 'above'],
		['ArrowUp', { path: [0], offset: 2 }, -1, 'below']
	] as const) {
		it(`${key} with the moving end on the document's edge line goes on as a caret's ${key}`, async () => {
			const env = makeKeydownEnv(SOURCE);
			env.selection.enterCrossBlock({ path: [1], offset: 1 }, { ...focus, path: [...focus.path] });

			expect(await env.keydown.handleKeyDown(press(key))).toBe(true);

			expect(env.selection.ownsRange).toBe(false);
			expect(env.revealed.at(-1)).toEqual(focus.path);
			expect(env.rootFocus.moveFocus).toHaveBeenCalledWith(past, { stickyColumnFrom: from });
		});
	}

	it('Escape collapses to the range start', async () => {
		const env = envAcrossFirstTwo();

		expect(await env.keydown.handleKeyDown(press('Escape'))).toBe(true);

		expect(env.selection.ownsRange).toBe(false);
		expect(env.revealed.at(-1)).toEqual([0]);
	});

	// The Escape branch is explicitly modifier-free. A modified Escape belongs to whatever else
	// handles it, and collapsing on it would steal the chord.
	for (const [name, init] of [
		['Shift+Escape', { shiftKey: true }],
		['Ctrl+Escape', { ctrlKey: true }],
		['Alt+Escape', { altKey: true }]
	] as const) {
		it(`${name} falls through with the selection intact`, async () => {
			const env = envAcrossFirstTwo();

			expect(await env.keydown.handleKeyDown(press('Escape', init))).toBe(false);

			expect(env.selection.ownsRange).toBe(true);
		});
	}

	// Navigation is not an edit, so it stays live where the destructive branch stops.
	it('still collapses in reading mode', async () => {
		const env = envAcrossFirstTwo('reading');

		expect(await env.keydown.handleKeyDown(press('ArrowLeft'))).toBe(true);

		expect(env.selection.ownsRange).toBe(false);
	});
});

describe('cross-block keydown: extend', () => {
	it('Shift+ArrowDown from the moving end steps it onto the next line, the anchor kept', async () => {
		const env = envAcrossFirstTwo();

		expect(await env.keydown.handleKeyDown(press('ArrowDown', { shiftKey: true }))).toBe(true);

		expect(env.selection.focus).toEqual({ path: [2], offset: 0 });
		expect(env.selection.anchor).toEqual({ path: [0], offset: 1 });
		expect(env.showSelectionEnd).toHaveBeenCalledTimes(1);
	});

	// Pulling the focus back onto the anchor's own block leaves a range inside it, which the
	// restore puts back natively rather than as a zero-width range across blocks.
	it('Shift+ArrowUp back onto the anchor block leaves cross-block mode', async () => {
		const env = envAcrossFirstTwo();

		expect(await env.keydown.handleKeyDown(press('ArrowUp', { shiftKey: true }))).toBe(true);

		expect(env.selection.ownsRange).toBe(false);
		expect(env.selection.focus).toBeNull();
		expect(env.revealed.at(-1)).toEqual([0]);
		expect(env.showSelectionEnd).not.toHaveBeenCalled();
	});

	// A held key sends its presses faster than a step lands, so each must read the end the one
	// before it wrote.
	it('two Shift+ArrowRight presses in a row step the end twice', async () => {
		const env = envAcrossFirstTwo();
		const right = () => env.keydown.handleKeyDown(press('ArrowRight', { shiftKey: true }));

		await Promise.all([right(), right()]);

		expect(env.selection.focus).toEqual({ path: [2], offset: 0 });
	});

	for (const [mod, init] of DOC_EDGE_CHORDS) {
		it(`${mod}+Shift+End extends to the document end`, async () => {
			const env = envAcrossFirstTwo();

			expect(await env.keydown.handleKeyDown(press('End', init))).toBe(true);

			expect(env.selection.focus?.path).toEqual([2]);
			expect(env.showSelectionEnd).toHaveBeenCalledTimes(1);
		});

		it(`${mod}+Shift+Home extends backwards to the document start`, async () => {
			const env = makeKeydownEnv(SOURCE);
			env.selection.enterCrossBlock({ path: [2], offset: 1 }, { path: [1], offset: 2 });

			expect(await env.keydown.handleKeyDown(press('Home', init))).toBe(true);

			expect(env.selection.focus?.path).toEqual([0]);
			expect(env.selection.anchor?.path).toEqual([2]);
		});
	}
});

describe('cross-block keydown: doc-edge from a collapsed caret', () => {
	// The consumed key is what this case can assert: entering cross-block reads the native caret, which
	// needs `document.activeElement === blockEl`, and the env's block elements are detached.
	for (const [mod, init] of DOC_EDGE_CHORDS) {
		for (const key of ['End', 'Home']) {
			it(`${mod}+Shift+${key} is claimed with no range yet open`, async () => {
				const env = makeKeydownEnv(SOURCE);

				expect(await env.keydown.handleKeyDown(press(key, init))).toBe(true);
			});
		}
	}
});
