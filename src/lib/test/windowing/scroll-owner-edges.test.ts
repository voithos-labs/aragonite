// @vitest-environment jsdom
// Who asks the scroll owner to hold a document edge, what a held edge beats, and when it lets go.
// Miss-analysis: every hold row held a block or a placed target, and none asked for an edge the
// browser's own scroll was heading to; then every key row took the key for the scroll, so a key the
// browser ignores held the edge too, and none grew the end right after the write that reached it.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { rendered } from '#lib/rendered.js';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '../harness/mount-editor.svelte';
import { stubScrollOwner, stubScrollport } from '../harness/stub-scrollport';

const END = 900;

/** An owner whose rounds move the block it holds, the caret's block when `caret`. */
function makeOwner(opts: { caret?: boolean } = {}) {
	let growth = 0;
	let end = END;
	const port = stubScrollport({ viewportHeight: 100, maxScrollTop: () => end });
	const owner = stubScrollOwner(port);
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
	/** The browser's own scroll moving the page to `top`. */
	function browserScroll(top: number): void {
		port.setScrollTop(top);
		owner.scrolled();
	}
	browserScroll(300);
	/** A round in which the held block moves `by` px and the page's end `endBy`. */
	async function round(by = 40, endBy = 0): Promise<void> {
		owner.beginRound();
		growth += by;
		end += endBy;
		await rendered();
	}
	return { port, owner, round, browserScroll };
}

function keyOn(target: HTMLElement, init: KeyboardEventInit): KeyboardEvent {
	const e = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
	target.dispatchEvent(e);
	return e;
}

const block = () => document.body.appendChild(document.createElement('div'));

describe('scroll owner: a held document edge', () => {
	afterEach(() => vi.restoreAllMocks());

	it('End holds the end once the browser scrolls toward it', async () => {
		const { port, owner, round, browserScroll } = makeOwner();
		owner.release(keyOn(block(), { key: 'End' }));
		browserScroll(500);
		await round();
		expect(port.scrollTop()).toBe(END);
	});

	it('Ctrl+Home holds the start', async () => {
		const { port, owner, round, browserScroll } = makeOwner();
		owner.release(keyOn(block(), { key: 'Home', ctrlKey: true }));
		browserScroll(200);
		await round();
		expect(port.scrollTop()).toBe(0);
	});

	it('a round that closes before the first scroll event finds the scroll already under way', async () => {
		const { port, owner, round } = makeOwner();
		owner.release(keyOn(block(), { key: 'Home' }));
		port.setScrollTop(250);
		await round();
		expect(port.scrollTop()).toBe(0);
	});

	it('a scroll that reached the end before its first event is held as the end grows', async () => {
		const { port, owner, round } = makeOwner();
		owner.release(keyOn(block(), { key: 'End' }));
		port.setScrollTop(END);
		await round();
		await round(40, 100);
		expect(port.scrollTop()).toBe(END + 100);
	});

	it('a scroll long after a key the browser ignored holds nothing', async () => {
		const { port, owner, round, browserScroll } = makeOwner();
		const asked = keyOn(block(), { key: 'End', ctrlKey: true });
		owner.release(asked);
		vi.spyOn(performance, 'now').mockReturnValue(asked.timeStamp + 5000);
		browserScroll(400);
		await round();
		expect(port.scrollTop()).toBe(440);
	});

	it('a key the browser scrolls nowhere by holds nothing, whatever the editor writes after', async () => {
		const { port, owner, round } = makeOwner();
		owner.release(keyOn(block(), { key: 'End', ctrlKey: true }));
		await round();
		owner.scrolled();
		await round();
		expect(port.scrollTop()).toBe(380);
	});

	it('Cmd+Down holds the end on a Mac alone: elsewhere it scrolls a line', async () => {
		for (const [platform, landed] of [
			['MacIntel', END],
			['Linux x86_64', 380]
		] as const) {
			vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
			const { port, owner, round, browserScroll } = makeOwner();
			owner.release(keyOn(block(), { key: 'ArrowDown', metaKey: true }));
			browserScroll(340);
			await round();
			expect(port.scrollTop(), platform).toBe(landed);
		}
	});

	it('the end that grows right after the write that reached it is held too', async () => {
		const { port, owner, round, browserScroll } = makeOwner();
		owner.release(keyOn(block(), { key: 'End' }));
		browserScroll(500);
		await round();
		expect(port.scrollTop()).toBe(END);
		// No scroll event yet: WebKit sends the one for that write after this round.
		await round(40, 100);
		expect(port.scrollTop()).toBe(END + 100);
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
			const { port, owner, round, browserScroll } = makeOwner();
			owner.release(asked);
			browserScroll(400);
			await round();
			expect(port.scrollTop()).toBe(440);
		}
	});

	it('a key that asked for the edge beats the block holding the caret or the focus', async () => {
		const { port, owner, round, browserScroll } = makeOwner({ caret: true });
		owner.release(keyOn(block(), { key: 'Home' }));
		browserScroll(250);
		await round();
		expect(port.scrollTop()).toBe(0);
	});

	it('the block holding the caret beats an end only scrolled to', async () => {
		const { port, round, browserScroll } = makeOwner({ caret: true });
		browserScroll(END);
		await round(-40);
		expect(port.scrollTop()).toBe(END - 40);
	});

	it('the next gesture lets go', async () => {
		const { port, owner, round, browserScroll } = makeOwner();
		owner.release(keyOn(block(), { key: 'End' }));
		browserScroll(400);
		owner.release(new Event('pointerdown'));
		await round();
		expect(port.scrollTop()).toBe(440);
	});

	it('a scroll that reaches the end holds it, and one that leaves it lets go', async () => {
		const { port, round, browserScroll } = makeOwner();
		browserScroll(END);
		await round(-40);
		expect(port.scrollTop()).toBe(END);
		browserScroll(END - 300);
		await round();
		expect(port.scrollTop()).toBe(END - 260);
	});

	it('lets go once the edge is reached and measured, so a later round holds the block', async () => {
		const { port, owner, round, browserScroll } = makeOwner();
		owner.release(keyOn(block(), { key: 'End' }));
		browserScroll(500);
		await round();
		expect(port.scrollTop()).toBe(END);
		await rendered();
		port.setScrollTop(END - 200);
		await round();
		expect(port.scrollTop()).toBe(END - 160);
	});
});

describe('scroll owner: what it hears ends with the editor', () => {
	afterEach(destroyMountedEditors);

	it('unmounting a page-scrolled editor leaves no scroll listener on the window', async () => {
		installLayoutStubs();
		const add = vi.spyOn(window, 'addEventListener');
		const remove = vi.spyOn(window, 'removeEventListener');
		const editor = mountEditor({ source: 'One.\n\nTwo.\n', scrollMode: 'host' });
		await editor.settle();
		await editor.destroy();
		const scrollListeners = (spy: typeof add) =>
			spy.mock.calls.filter(([type]) => type === 'scroll').map(([, listener]) => listener);
		const removed = new Set(scrollListeners(remove));
		expect(scrollListeners(add).filter((listener) => !removed.has(listener))).toEqual([]);
		add.mockRestore();
		remove.mockRestore();
	});
});
