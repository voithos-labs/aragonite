// The dispatch's third answer to a painted range: hand it to the injected cross-block handler.
// Which ids take that path is the set's decision, whether they may is the router's, and a router
// that reaches nothing must still decline rather than reach the focused block's own offsets.
import { describe, it, expect, vi } from 'vitest';
import {
	canRunCommandById,
	dispatchKindCommand,
	isCommandActiveById,
	runCommandById,
	type CrossBlockCommandRouter,
	type KindCommandTarget
} from '#lib/schema/block-commands.js';
import { TOOLBAR_COMMANDS } from '#lib/schema/commands.js';
import { normalizeKeybindingOverrides } from '#lib/schema/keybinding-overrides.js';
import { commandContext, INERT_RANGE_ROUTER } from '../harness/command-context';

const TOGGLES = [
	TOOLBAR_COMMANDS.toggleStrong,
	TOOLBAR_COMMANDS.toggleEmphasis,
	TOOLBAR_COMMANDS.toggleStrikethrough,
	TOOLBAR_COMMANDS.toggleCode
] as const;

// Every case has a painted range unless it says otherwise.
const context = (over: Parameters<typeof commandContext>[0] = {}) =>
	commandContext({ ownsRange: () => true, ...over });

function router(over: Partial<CrossBlockCommandRouter> = {}): CrossBlockCommandRouter {
	return { canRun: () => true, run: () => true, isActive: () => true, ...over };
}

const surface = (runCommand = vi.fn(() => true)): KindCommandTarget => ({
	kind: 'paragraph',
	runCommand,
	isCommandActive: () => true
});

describe('a range command with the branch wired', () => {
	const ctx = context({ crossBlockCommands: router() });

	it.each(TOGGLES)('%s is admissible, and the press spends the arm, not the surface', (id) => {
		const run = vi.fn(() => true);
		expect(canRunCommandById(id, surface(), ctx)).toBe(true);
		expect(runCommandById(id, undefined, surface(run), ctx)).toBe(true);
		expect(run).not.toHaveBeenCalled();
	});

	it('the link editor stays declined: it creates over one block, and no branch answers for it', () => {
		expect(canRunCommandById(TOOLBAR_COMMANDS.editLink, surface(), ctx)).toBe(false);
		expect(runCommandById(TOOLBAR_COMMANDS.editLink, undefined, surface(), ctx)).toBe(false);
	});

	it('a router that declines the id declines the press, rather than falling through', () => {
		const run = vi.fn(() => true);
		const declining = context({ crossBlockCommands: router({ canRun: () => false }) });
		expect(canRunCommandById(TOGGLES[0], surface(), declining)).toBe(false);
		expect(runCommandById(TOGGLES[0], undefined, surface(run), declining)).toBe(false);
		expect(run).not.toHaveBeenCalled();
	});

	it('an id with no range form still runs on the focused surface', () => {
		const run = vi.fn(() => true);
		expect(runCommandById('block.insertTab', undefined, surface(run), ctx)).toBe(true);
		expect(run).toHaveBeenCalled();
	});

	// The editor's range inside one block keeps the block's own route, the range kept.
	it('a line break over a range inside one block runs on the focused surface', () => {
		const run = vi.fn(() => true);
		const routed = vi.fn(() => true);
		const inOne = context({
			ownsRange: () => true,
			rangeInOneBlock: () => true,
			crossBlockCommands: router({ run: routed })
		});
		expect(runCommandById('block.split', undefined, surface(run), inOne)).toBe(true);
		expect(run).toHaveBeenCalled();
		expect(routed).not.toHaveBeenCalled();
	});

	// As its key does: the range's handler removes the range, then breaks where text lands.
	it('a line break goes to the range handler, not the focused surface', () => {
		const run = vi.fn(() => true);
		const routed = vi.fn(() => true);
		const wired = context({ crossBlockCommands: router({ run: routed }) });
		expect(runCommandById('block.split', undefined, surface(run), wired)).toBe(true);
		expect(routed).toHaveBeenCalledWith('block.split', undefined);
		expect(run).not.toHaveBeenCalled();
	});
});

// A router that reaches nothing makes the rewrites decline rather than rewrite the focused block.
describe('a range command whose branch reaches nothing', () => {
	it.each(TOGGLES)('%s declines, and the focused surface is never asked', (id) => {
		const run = vi.fn(() => true);
		const inert = context({ crossBlockCommands: INERT_RANGE_ROUTER });
		expect(canRunCommandById(id, surface(), inert)).toBe(false);
		expect(runCommandById(id, undefined, surface(run), inert)).toBe(false);
		expect(run).not.toHaveBeenCalled();
	});
});

describe('the pressed-state read follows the same route', () => {
	it('the branch answers over a range, and the surface answers at a caret', () => {
		const armed = context({ crossBlockCommands: router({ isActive: () => false }) });
		expect(isCommandActiveById(TOGGLES[0], surface(), armed)).toBe(false);
		const collapsed = context({ ownsRange: () => false });
		expect(isCommandActiveById(TOGGLES[0], surface(), collapsed)).toBe(true);
	});

	it('a range no branch reads has no pressed state, whatever the resting caret sits inside', () => {
		expect(isCommandActiveById(TOGGLES[0], surface(), context())).toBe(false);
		expect(isCommandActiveById(TOOLBAR_COMMANDS.editLink, surface(), context())).toBe(false);
	});
});

// Miss-analysis: no test dispatched a range-routed chord at a container with a live router.
describe('a chord that bubbles to a container over a range', () => {
	it('declines, and neither the cross-block handler nor the container runs it', () => {
		const run = vi.fn(() => true);
		const runCommand = vi.fn(() => true);
		const overrides = normalizeKeybindingOverrides([
			{ kind: 'blockquote', chord: 'Mod+B', command: TOOLBAR_COMMANDS.toggleStrong }
		]);
		const ctx = context({
			crossBlockCommands: router({ run }),
			keybindingOverrides: () => overrides
		});

		expect(dispatchKindCommand('Mod+B', { kind: 'blockquote', runCommand }, ctx)).toBe(false);
		expect(run).not.toHaveBeenCalled();
		expect(runCommand).not.toHaveBeenCalled();
	});
});
