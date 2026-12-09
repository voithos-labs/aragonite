// A kind's keymap chords are checked when the kind registers, in every build, so a mistyped
// `Ctrl+B` never collapses to a bare `B` that fires on each plain keypress; and the commands a
// kind binds, read once per kind and kept, follow a later registration.
// Miss-analysis: no test registered a malformed chord and read the stored keymap, and no test
// changed a keymap after the kept read.
import { describe, it, expect } from 'vitest';
import { augmentBuiltin } from '#lib/schema/block-kind-descriptor.js';
import { kindBindsCommand, resolveBinding } from '#lib/schema/commands.js';
import { noPlugins } from '#lib/schema/plugin-activation.js';
import { testLeaf } from '../harness/test-kinds';

const MALFORMED = ['Ctrl+B', 'Mod+', 'Cmd+Shift+K'];

describe('a malformed kind keymap chord', () => {
	it.each(MALFORMED)('%s throws at registerKindWithView', (chord) => {
		expect(() =>
			testLeaf('spec-malformed-chord', { keymap: [{ chord, command: 'format.toggleStrong' }] })
		).toThrow(/malformed/);
	});

	it.each(MALFORMED)('%s throws at augmentBuiltin', (chord) => {
		const kind = testLeaf('spec-augmented-chord');

		expect(() =>
			augmentBuiltin(kind, { keymap: [{ chord, command: 'format.toggleStrong' }] })
		).toThrow(/malformed/);
	});

	it('a well-formed keymap registers', () => {
		expect(() =>
			testLeaf('spec-good-chord', { keymap: [{ chord: 'Mod+B', command: 'format.toggleStrong' }] })
		).not.toThrow();
	});

	// The resolvers compare stored chords without normalizing, so registration must store the
	// normal form or a chord declared out of modifier order would never match a keypress.
	it.each(['register', 'augment'])('a chord declared out of order binds at %s', (entry) => {
		const keymap = [{ chord: 'Shift+Mod+b', command: 'format.toggleStrong' as const }];
		const kind =
			entry === 'register' ? testLeaf('spec-order', { keymap }) : testLeaf('spec-order-aug');
		if (entry === 'augment') augmentBuiltin(kind, { keymap });

		expect(resolveBinding('Mod+Shift+B', kind, undefined, noPlugins)?.command).toBe(
			'format.toggleStrong'
		);
	});
});

describe('the commands a kind binds', () => {
	it('follow a keymap augmented after the first read', () => {
		const kind = testLeaf('spec-bound-later');
		expect(kindBindsCommand(kind, 'format.toggleStrong')).toBe(false);

		augmentBuiltin(kind, { keymap: [{ chord: 'Mod+B', command: 'format.toggleStrong' }] });

		expect(kindBindsCommand(kind, 'format.toggleStrong')).toBe(true);
	});
});
