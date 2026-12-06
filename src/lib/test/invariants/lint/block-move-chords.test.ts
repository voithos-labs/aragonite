/**
 * G4.434: the block move's chords have one home. Every kind a caret or a whole-block focus sits
 * on answers Alt+ArrowUp and Alt+ArrowDown with a move, from `schema/commands.ts :: kindKeymap`,
 * unless its own keymap binds the chord; no other source spells the pair.
 * Miss-analysis: each kind copied the pair into its keymap, and the title row never got one.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { kindKeymap, resolveBinding } from '#lib/schema/commands.js';
import { normalizeKeybindingOverrides } from '#lib/schema/keybinding-overrides.js';
import { noPlugins } from '#lib/schema/plugin-activation.js';
import {
	getAllRegisteredKinds,
	tryGetBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { installPluginList } from '#lib/schema/plugin-unit.js';
import { installOwnSyntax } from '#lib/schema/own-syntax.js';
import { admonitions } from '#packages/admonitions/src/index.js';
import { details } from '#packages/details/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import { mermaid } from '#packages/mermaid/src/index.js';
import { parrot } from '#packages/parrot/src/index.js';
import { toc } from '#packages/toc/src/index.js';
import { collectEditorSources, LIBRARY_ROOTS } from './scan-source';

const MOVES = new Set(['block.moveUp', 'block.moveDown', 'table.moveRowUp', 'table.moveRowDown']);

const VALUES = installPluginList(
	[admonitions, details, footnotes, parrot, latex, toc, mermaid],
	({ cause }) => {
		throw cause;
	}
);
beforeEach(() => {
	installOwnSyntax(VALUES, ({ cause }) => {
		throw cause;
	});
});

describe('the block move chords (G4.434)', () => {
	it('every kind a caret or a whole-block focus sits on moves on Alt+ArrowUp and Alt+ArrowDown', () => {
		const missing: string[] = [];
		for (const kind of getAllRegisteredKinds()) {
			const descriptor = tryGetBlockKindDescriptor(kind)!;
			if (descriptor.isContainer && descriptor.blockFocus !== 'whole-block') continue;
			for (const chord of ['Alt+ArrowUp', 'Alt+ArrowDown']) {
				const binding = kindKeymap(kind).find((b) => b.chord === chord);
				if (!binding || !MOVES.has(binding.command)) missing.push(`${kind} ${chord}`);
			}
		}
		expect(missing).toEqual([]);
	});

	// Walked at collection: a tree walk inside a test outruns its timeout on a busy machine.
	const pair = /chord: 'Alt\+Arrow(Up|Down)', command: 'block\.move(Up|Down)'/;
	const spelled = collectEditorSources(LIBRARY_ROOTS)
		.filter((file) => !file.relPath.endsWith('schema/commands.ts') && pair.test(file.code))
		.map((file) => file.relPath);
	it('no source but the default spells the move pair', () => {
		expect(spelled).toEqual([]);
	});
});

// What the default must never take: a consumer's binding, a table cell's row move, and the keys a
// title row already had.
describe('the block move default yields', () => {
	const at = (kind: string, chord: string, overrides = normalizeKeybindingOverrides([])) =>
		resolveBinding(chord, kind as never, overrides, noPlugins)?.command ?? null;

	it("to a consumer's `keybindings` entry, rebound or disabled", () => {
		const rebound = normalizeKeybindingOverrides([
			{ chord: 'Alt+ArrowUp', command: 'heading.cycle', arg: 1 },
			{ chord: 'Alt+ArrowDown', command: null }
		]);
		for (const kind of ['paragraph', 'directiveOpenerLine']) {
			expect(at(kind, 'Alt+ArrowUp', rebound)).toBe('heading.cycle');
			expect(at(kind, 'Alt+ArrowDown', rebound)).toBeNull();
		}
	});

	it("to a table cell's row move", () => {
		expect(at('tableCell', 'Alt+ArrowUp')).toBe('table.moveRowUp');
		expect(at('tableCell', 'Alt+ArrowDown')).toBe('table.moveRowDown');
		expect(at('tableCell', 'Mod+Alt+ArrowUp')).toBe('block.moveUp');
	});

	// Vertical motion isn't a Mac's caret key, so Option+Up/Down stays the move there.
	it("on a Mac too, where only the horizontal Option keys are the caret's", () => {
		vi.stubGlobal('navigator', { platform: 'MacIntel' });
		for (const kind of ['paragraph', 'directiveOpenerLine']) {
			expect(at(kind, 'Alt+ArrowUp')).toBe('block.moveUp');
			expect(at(kind, 'Alt+ArrowDown')).toBe('block.moveDown');
		}
	});
	afterEach(() => vi.unstubAllGlobals());

	it("to a title row's own keys, which it only joins", () => {
		const row = 'directiveOpenerLine';
		expect(at(row, 'Enter')).toBe('chrome.descendToBody');
		expect(at(row, 'Backspace')).toBe('block.mergePrev');
		expect(at(row, 'Delete')).toBe('block.mergeNext');
		expect(at(row, 'Alt+ArrowUp')).toBe('block.moveUp');
	});
});
