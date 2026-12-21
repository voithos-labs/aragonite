// A command run while a widget's source is shown waits for the source's fold to settle, then
// writes. The paragraph and the table cell both take this from `afterSourceCommit`.
// Miss-analysis: every fold the command route met settled at once, so a bare render passed for a wait.
import { describe, it, expect } from 'vitest';
import { rendered } from '#lib/rendered.js';
import {
	createInlineCommands,
	type InlineCommandsDeps
} from '#lib/components/blocks/text/inline-commands.js';

// The fold's write is held behind `foldGate`, as the clipboard suite holds its own behind a gate.
function heldFoldCommands() {
	const order: string[] = [];
	const foldedAt: number[] = [];
	let showing = true;
	let openGate!: () => void;
	const foldGate = new Promise<void>((resolve) => {
		openGate = resolve;
	});

	const commands = createInlineCommands({
		widgets: {
			isRevealing: () => showing,
			foldRevealBeforeMutation: (offset: number) => {
				foldedAt.push(offset);
				showing = false;
				return { caret: offset, settled: foldGate.then(() => void order.push('fold-write')) };
			}
		}
	} as unknown as InlineCommandsDeps);

	return { commands, order, foldedAt, openGate };
}

describe('afterSourceCommit: a command waits for the reveal fold', () => {
	it('holds the command’s write until the fold’s write settles', async () => {
		const { commands, order, foldedAt, openGate } = heldFoldCommands();
		let written!: () => void;
		const wrote = new Promise<void>((resolve) => (written = resolve));

		commands.perform(
			'format.toggleStrong',
			() => {
				order.push('command-write');
				written();
			},
			5
		);
		await rendered();
		await rendered();

		expect(foldedAt).toEqual([5]);
		expect(order).toEqual([]);

		openGate();
		await wrote;
		expect(order).toEqual(['fold-write', 'command-write']);
	});
});
