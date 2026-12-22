// @vitest-environment jsdom
// Who asks the scroll owner to hold a document edge, what a held edge beats, and when it lets go.
// Miss-analysis: every hold row held a block or a placed target, and none asked for an edge the
// browser's own scroll was heading to.
import { describe, it, expect } from 'vitest';
import { rendered } from '#lib/rendered.js';
import { stubScrollOwner, stubScrollport } from '../harness/stub-scrollport';

const END = 900;

/** An owner whose next round moves the block it holds by `grow`, the caret's block when `caret`. */
function makeOwner(opts: { caret?: boolean } = {}) {
	const port = stubScrollport({ viewportHeight: 100, maxScrollTop: END });
	const owner = stubScrollOwner(port);
	let growth = 0;
	owner.resolveTargetsWith({
		resolve: () => null,
		holdForRound: () => {
			const from = growth;
			return { moved: () => growth - from, caret: opts.caret ?? false };
		},
		follow: (path) => () => [...path],
		mountTop: () => null,
		pathAt: () => null,
		syncScrollTop: () => {}
	});
	port.setScrollTop(300);
	/** A round in which the held block moves 40px. */
	async function round(): Promise<void> {
		owner.beginRound();
		growth += 40;
		await rendered();
	}
	return { port, owner, round };
}

function keyOn(target: HTMLElement, init: KeyboardEventInit): KeyboardEvent {
	const e = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
	target.dispatchEvent(e);
	return e;
}

const block = () => document.body.appendChild(document.createElement('div'));

describe('scroll owner: a held document edge', () => {
	it('End where the browser scrolls by it holds the end at the next round', async () => {
		const { port, owner, round } = makeOwner();
		owner.release(keyOn(block(), { key: 'End' }));
		await round();
		expect(port.scrollTop()).toBe(END);
	});

	it('Ctrl+Home holds the start', async () => {
		const { port, owner, round } = makeOwner();
		owner.release(keyOn(block(), { key: 'Home', ctrlKey: true }));
		await round();
		expect(port.scrollTop()).toBe(0);
	});

	it('a key a caret, a field or the editor takes holds nothing', async () => {
		const editable = block();
		// jsdom has no `isContentEditable`; a browser reads it off `contenteditable`.
		Object.defineProperty(editable, 'isContentEditable', { value: true });
		const field = document.body.appendChild(document.createElement('input'));
		const prevented = keyOn(block(), { key: 'End' });
		prevented.preventDefault();
		for (const asked of [
			keyOn(editable, { key: 'End' }),
			keyOn(field, { key: 'End' }),
			prevented,
			keyOn(block(), { key: 'End', shiftKey: true })
		]) {
			const { port, owner, round } = makeOwner();
			owner.release(asked);
			await round();
			expect(port.scrollTop()).toBe(340);
		}
	});

	it('the block holding the caret beats the held edge', async () => {
		const { port, owner, round } = makeOwner({ caret: true });
		owner.release(keyOn(block(), { key: 'End' }));
		await round();
		expect(port.scrollTop()).toBe(340);
	});

	it('the next gesture lets go', async () => {
		const { port, owner, round } = makeOwner();
		owner.release(keyOn(block(), { key: 'End' }));
		owner.release(new Event('pointerdown'));
		await round();
		expect(port.scrollTop()).toBe(340);
	});

	it('lets go once the edge is reached and measured, so a later round holds the block', async () => {
		const { port, owner, round } = makeOwner();
		owner.release(keyOn(block(), { key: 'End' }));
		await round();
		expect(port.scrollTop()).toBe(END);
		await rendered();
		port.setScrollTop(END - 200);
		await round();
		expect(port.scrollTop()).toBe(END - 160);
	});
});
