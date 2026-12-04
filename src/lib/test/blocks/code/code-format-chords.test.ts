// @vitest-environment jsdom
// A code block binds the same format chords as text, and the dispatch takes each one there without
// writing: it has no inline constructs, and an untaken chord would reach the browser's own bold or
// link. A raw-editable kind (an HTML block) takes them the same way.
// Miss-analysis: the e2e no-op checks pass either way, since a browser bold in the code block's
// plain-text surface changes nothing, so a format id the code block didn't claim went unseen.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { getBlockKindDescriptor } from '#lib/schema/block-kind-descriptor.js';
import { isInlineFormatCommand } from '#lib/schema/built-in-descriptors.js';
import { listInlineMarks } from '#lib/schema/inline-construct-policy.js';
import type { CommandId } from '#lib/schema/commands.js';
import {
	canRunCommandById,
	dispatchKeyCommand,
	runCommandById
} from '#lib/schema/block-commands.js';
import { commandContext } from '../../harness/command-context';
import { mountCode, type MountedCode } from './mount-code';

let mounted: MountedCode;
afterEach(async () => {
	if (mounted) await mounted.dispose();
	document.body.innerHTML = '';
});

const formatCommands = (kind: 'paragraph' | 'tableCell' | 'fencedCode'): string[] =>
	(getBlockKindDescriptor(kind).keymap ?? [])
		.map((binding) => binding.command)
		.filter(isInlineFormatCommand);

describe('the code block and the format chords', () => {
	it('binds the same format chords as a paragraph and a table cell', () => {
		mounted = mountCode('```\ncode\n```\n');
		const commands = formatCommands('fencedCode');
		expect(commands.length).toBeGreaterThan(1);
		expect(formatCommands('paragraph')).toEqual(commands);
		expect(formatCommands('tableCell')).toEqual(commands);
	});

	it('covers every built-in mark command', () => {
		mounted = mountCode('```\ncode\n```\n');
		const marks = listInlineMarks().map(({ mark }) => mark.command);
		expect(marks.length).toBeGreaterThan(1);
		expect(marks.filter((command) => !isInlineFormatCommand(command))).toEqual([]);
	});

	it.each(['fencedCode', 'htmlBlock'] as const)(
		'%s takes each chord, never asks its block, and reads as unable to run it',
		(kind) => {
			mounted = mountCode('```\ncode\n```\n');
			const bindings = (getBlockKindDescriptor(kind).keymap ?? []).filter((binding) =>
				isInlineFormatCommand(binding.command)
			);
			expect(bindings.length).toBeGreaterThan(1);
			for (const { chord, command } of bindings) {
				const runCommand = vi.fn(() => true);
				const target = { kind, runCommand };
				const id = command as CommandId;
				expect(dispatchKeyCommand(chord, target, commandContext()), chord).toBe(true);
				expect(canRunCommandById(id, target, commandContext()), chord).toBe(false);
				expect(runCommandById(id, undefined, target, commandContext()), chord).toBe(false);
				expect(runCommand, chord).not.toHaveBeenCalled();
			}
		}
	);
});
