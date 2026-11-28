// The check behind `EditorInstance.canRunCommand`, asked where commands are dispatched. What
// matters is that the two agree: an answer that disagrees with what running the command then does
// is a greyed-out button lying about the click under it.
import { describe, it, expect } from 'vitest';
import {
	canRunCommandById,
	runCommandById,
	dispatchKeyCommand,
	registerBlockCommand,
	type KindCommandTarget
} from '#lib/schema/block-commands.js';
import { TOOLBAR_COMMANDS } from '#lib/index.js';
import { normalizeKeybindingOverrides } from '#lib/schema/keybinding-overrides.js';
import type { AnyCommandId } from '#lib/schema/command-id.js';
import type { NodeView } from '#lib/core/node-views.js';
import type { PresentationMode } from '#lib/presentation-mode.js';
import { allowDevWarns } from '../support/warn-gate';
import { commandContext as context } from '../harness/command-context';

/** A focused block that answers every built-in id, so the answer comes from the dispatch alone. */
const surface = (): KindCommandTarget => ({ kind: 'paragraph', runCommand: () => true });

/** The same block once it resolves a plugin command: the level the check must not redo itself. */
const mintedSurface = (): KindCommandTarget => ({
	...surface(),
	getCommandContext: () => ({
		node: { kind: 'paragraph', leadingTrivia: '', raw: '' } as unknown as NodeView,
		updateMetadata: () => {},
		replaceRaw: () => {}
	})
});

const reading = (): PresentationMode => 'reading';
const TOOLBAR_IDS = Object.values(TOOLBAR_COMMANDS);

describe('the toolbar scenario', () => {
	it('a collapsed caret admits every published toolbar id', () => {
		for (const id of TOOLBAR_IDS) expect(canRunCommandById(id, surface(), context())).toBe(true);
	});

	// With no cross-block router passed in, the rewrites decline rather than falling through to the
	// focused block's own offsets.
	it('a painted range with no cross-block branch declines the rewrites and nothing else', () => {
		const ctx = context({ ownsRange: () => true });
		for (const id of TOOLBAR_IDS) expect(canRunCommandById(id, surface(), ctx)).toBe(false);
		// A line break runs after the range's removal, which only the range's handler makes.
		expect(canRunCommandById('block.split', surface(), ctx)).toBe(false);
		expect(canRunCommandById('block.insertTab', surface(), ctx)).toBe(true);
		expect(canRunCommandById('history.undo', null, ctx)).toBe(true);
	});

	it('reading mode declines everything; an unfocused document declines the block-local half', () => {
		const inReading = context({ getPresentationMode: reading });
		expect(canRunCommandById('format.toggleStrong', surface(), inReading)).toBe(false);
		expect(canRunCommandById('history.undo', null, inReading)).toBe(false);
		// The gap caret's shape: no focused block, the global commands still available.
		expect(canRunCommandById('format.toggleStrong', null, context())).toBe(false);
		expect(canRunCommandById('history.undo', null, context())).toBe(true);
	});

	// Run still takes the id, so its chord never falls through to the browser's own undo.
	it('the history ids read idle with nothing to undo or redo, and are still taken', () => {
		const empty = context({ undoStack: { canUndo: false, canRedo: true } });
		expect(canRunCommandById('history.undo', null, empty)).toBe(false);
		expect(canRunCommandById('history.redo', null, empty)).toBe(true);
		expect(runCommandById('history.undo', undefined, null, empty)).toBe(true);
	});

	it('an id the entry point cannot reach is never admitted: unknown, or created with no context', () => {
		const minted = registerBlockCommand('paragraph', 'demo.minted', () => true);
		expect(canRunCommandById(minted, surface(), context())).toBe(false);
		expect(canRunCommandById('nope.nope' as AnyCommandId, surface(), context())).toBe(false);
		// Whether it can run is the target's to answer: one resolving the plugin handler allows it.
		expect(canRunCommandById(minted, mintedSurface(), context())).toBe(true);
	});
});

describe('the read agrees with the dispatch it describes', () => {
	// Miss-analysis: no scenario's target had `getCommandContext`, so the missing plugin level hid.
	it('every (id, scenario) verdict is what the entry point then answers', () => {
		const minted = registerBlockCommand('paragraph', 'demo.agree', () => true);
		const scenarios = [
			{ name: 'collapsed caret', ctx: () => context(), target: surface },
			{
				name: 'cross-block range, no arm',
				ctx: () => context({ ownsRange: () => true }),
				target: surface
			},
			{
				name: 'cross-block range, arm wired',
				ctx: () =>
					context({
						ownsRange: () => true,
						crossBlockCommands: {
							canRun: (id) => id.startsWith('format.'),
							run: (id) => id.startsWith('format.'),
							isActive: () => false
						}
					}),
				target: surface
			},
			{
				name: 'reading mode',
				ctx: () => context({ getPresentationMode: reading }),
				target: surface
			},
			{ name: 'nothing focused', ctx: () => context(), target: () => null },
			{ name: 'minted-capable surface', ctx: () => context(), target: mintedSurface }
		];
		const ids: AnyCommandId[] = [
			...TOOLBAR_IDS,
			'block.split',
			'history.undo',
			minted,
			'nope.nope' as AnyCommandId
		];

		for (const scenario of scenarios) {
			for (const id of ids) {
				const ctx = scenario.ctx();
				const target = scenario.target();
				const verdict = canRunCommandById(id, target, ctx);
				expect(runCommandById(id, undefined, target, ctx), `${id} @ ${scenario.name}`).toBe(
					verdict
				);
			}
		}
		// The ids no level resolves do nothing at every block that had a level to try.
		allowDevWarns(['commands']);
	});

	it('predicts the chord path too, since both meet the same admissibility', () => {
		const ctx = context({ ownsRange: () => true });
		const overrides = normalizeKeybindingOverrides([
			{ chord: 'Mod+Alt+G', command: 'format.toggleStrong', kind: 'paragraph' }
		]);
		expect(canRunCommandById('format.toggleStrong', surface(), ctx)).toBe(false);
		expect(
			dispatchKeyCommand('Mod+Alt+G', surface(), { ...ctx, keybindingOverrides: () => overrides })
		).toBe(false);

		const collapsed = context();
		expect(canRunCommandById('format.toggleStrong', surface(), collapsed)).toBe(true);
		expect(
			dispatchKeyCommand('Mod+Alt+G', surface(), {
				...collapsed,
				keybindingOverrides: () => overrides
			})
		).toBe(true);
	});
});
