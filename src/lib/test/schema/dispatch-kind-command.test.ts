import { describe, it, expect, vi, afterEach } from 'vitest';
import { dispatchKindCommand } from '#lib/schema/block-commands.js';
import type { AnyCommandId } from '#lib/schema/command-id.js';
import { normalizeKeybindingOverrides } from '#lib/schema/keybinding-overrides.js';
import { takeDevWarns } from '../support/warn-gate';
import { commandContext, commandContextWith } from '../harness/command-context';

describe('container-bubble dispatch', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('dead-keys and warns once when a bound plugin id has no command here', () => {
		const id = 'demo/ghost' as AnyCommandId;
		const overrides = normalizeKeybindingOverrides([
			{ chord: 'Mod+Shift+K', command: id, kind: 'listItem' }
		]);
		const runCommand = vi.fn(() => false);

		const first = dispatchKindCommand(
			'Mod+Shift+K',
			{ kind: 'listItem', runCommand },
			commandContextWith(overrides)
		);
		const second = dispatchKindCommand(
			'Mod+Shift+K',
			{ kind: 'listItem', runCommand },
			commandContextWith(overrides)
		);

		expect(first).toBe(false);
		expect(second).toBe(false);
		expect(runCommand).not.toHaveBeenCalled();
		expect(takeDevWarns().map((w) => w.tag)).toEqual(['commands']);
	});

	it('falls through to runCommand for a built-in kind command', () => {
		const runCommand = vi.fn(() => true);

		// The built-in listItem keymap binds Tab → list.indent.
		const handled = dispatchKindCommand('Tab', { kind: 'listItem', runCommand }, commandContext());

		expect(handled).toBe(true);
		expect(runCommand).toHaveBeenCalledWith('list.indent', undefined, { afterRemoval: false });
	});

	it('returns false without warning when no binding resolves', () => {
		const runCommand = vi.fn(() => false);
		const handled = dispatchKindCommand(
			'Mod+J',
			{ kind: 'listItem', runCommand },
			commandContext()
		);
		expect(handled).toBe(false);
		expect(runCommand).not.toHaveBeenCalled();
		expect(takeDevWarns()).toEqual([]);
	});

	// Miss-analysis: the bubble's override tests varied scope, never id class, so no global id ran.
	it('declines a global id an override resolved here, loudly: the bubble has no global level', () => {
		const overrides = normalizeKeybindingOverrides([{ chord: 'Mod+J', command: 'history.undo' }]);
		const runCommand = vi.fn(() => false);

		const handled = dispatchKindCommand(
			'Mod+J',
			{ kind: 'listItem', runCommand },
			commandContextWith(overrides)
		);

		expect(handled).toBe(false);
		expect(runCommand).not.toHaveBeenCalled();
		expect(takeDevWarns().map((w) => w.tag)).toEqual(['commands']);
	});
});
