// What ends a typed run (the text typed so far, kept while a marker it finished holds the caret
// past it): anything but typing at that spot. The write that goes on with it holds it across the
// memory's own resets, a composition's start included.
import { describe, expect, it } from 'vitest';
import { createCaretMemory, type CaretMemory } from '#lib/caret/caret-memory.js';

const RUN = { without: ' here\n', from: 0, typed: '#', after: '# here\n', caret: 2 };
const TYPED = { text: 'xhere', caretAfter: 1 };

function memoryWithRun(): CaretMemory {
	const memory = createCaretMemory();
	memory.typedRun.keep(RUN);
	return memory;
}

describe('a typed run', () => {
	it.each<[string, (memory: CaretMemory) => void]>([
		['an arrow', (m) => m.noteKey({ key: 'ArrowRight' }, null)],
		['Home', (m) => m.noteKey({ key: 'Home' }, null)],
		['Backspace', (m) => m.noteKey({ key: 'Backspace' }, null)],
		['Enter', (m) => m.noteKey({ key: 'Enter' }, null)],
		['a click, a paste or an undo', (m) => m.forget()],
		['a format chord', (m) => m.pendingMarks.forBlock({}).toggle('strong')]
	])('ends at %s', (_name, move) => {
		const memory = memoryWithRun();
		move(memory);
		expect(memory.typedRun.kept()).toBe(false);
	});

	it.each(['x', 'Shift', 'Process', 'Unidentified'])('waits through the keydown of %s', (key) => {
		const memory = memoryWithRun();
		memory.noteKey({ key }, null);
		expect(memory.typedRun.kept()).toBe(true);
	});

	it.each<[string, (memory: CaretMemory) => void]>([
		['a key', (m) => m.noteTyping()],
		['a composition', (m) => m.forget()]
	])('is there for the write of %s, in whatever block it lands', (_name, reset) => {
		const memory = memoryWithRun();
		const held = memory.holdInsertion({});
		reset(memory);
		held.spend('here', TYPED);
		expect(memory.typedRun.spend()).toBe(RUN);
		held.finish(true);
		expect(memory.typedRun.kept()).toBe(false);
	});

	it('ends with a write that inserts nothing, and waits on past one that changes nothing', () => {
		const deleting = memoryWithRun();
		const deleted = deleting.holdInsertion({});
		deleted.spend('here', { text: 'ere', caretAfter: 0 });
		deleted.finish(true);
		expect(deleting.typedRun.kept()).toBe(false);

		const idle = memoryWithRun();
		idle.holdInsertion({}).finish(false);
		expect(idle.typedRun.kept()).toBe(true);
	});
});
