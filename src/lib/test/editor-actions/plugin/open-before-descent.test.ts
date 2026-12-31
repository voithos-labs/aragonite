import { describe, expect, it, vi } from 'vitest';
import { openBeforeDescent } from '#lib/editor-actions/plugin/container.js';

/** A container in state `collapsed` whose opening leaves it `after`, logging what runs. */
function descent(collapsed: boolean, after = false, opens = true) {
	const log: string[] = [];
	let closed = collapsed;
	const descend = openBeforeDescent({
		isCollapsed: () => closed,
		open: vi.fn(async () => {
			log.push('open');
			closed = after;
			return opens;
		}),
		descend: async (index) => {
			log.push(`descend ${index}`);
			return true;
		},
		undoStep: async (index, run) => {
			log.push(`step ${index}`);
			await run();
			log.push('end');
		}
	});
	return { log, descend };
}

describe('openBeforeDescent', () => {
	it('opens a collapsed container and descends inside one undo step', async () => {
		const { log, descend } = descent(true);
		expect(await descend(0)).toBe(true);
		expect(log).toEqual(['step 0', 'open', 'descend 0', 'end']);
	});

	it('descends alone into an open one', async () => {
		const { log, descend } = descent(false);
		expect(await descend(0)).toBe(true);
		expect(log).toEqual(['descend 0']);
	});

	it.each([
		['its opening declines', true, false],
		['its opening is refused at the commit', true, true]
	])('stays where it is when %s', async (_name, after, opens) => {
		const { log, descend } = descent(true, after, opens);
		expect(await descend(0)).toBe(false);
		expect(log).toEqual(['step 0', 'open', 'end']);
	});
});
