// @vitest-environment jsdom
// Miss-analysis: the restore's tests read the selection it wrote, never where focus went, so a
// caret written into a rule, with focus left on the root and every key dead, passed.
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import {
	destroyMountedEditors,
	installLayoutStubs,
	mountEditor
} from '#lib/test/harness/mount-editor.svelte.js';
import { checkRestoredCaretFocus } from '#lib/invariants/restored-caret-focus.js';
import { takeDevWarnsOf } from '../support/warn-gate';

beforeAll(() => {
	installLayoutStubs();
});
afterEach(async () => {
	await destroyMountedEditors();
	document.body.innerHTML = '';
});

describe('a caret put back keeps focus inside its block (G1.280)', () => {
	it('fires for focus outside the block and holds for focus inside it', () => {
		document.body.innerHTML =
			'<div id="box"><div tabindex="-1" id="in"></div></div><button>B</button>';
		const box = document.getElementById('box')!;
		document.querySelector('button')!.focus();
		expect(checkRestoredCaretFocus(box)?.code).toBe('restored-caret-without-focus');
		document.getElementById('in')!.focus();
		expect(checkRestoredCaretFocus(box)).toBeNull();
	});

	it("the host's select with a caret on a rule leaves focus in the rule's block", async () => {
		const editor = mountEditor({ source: 'alpha\n\n---\n\nomega\n' });
		const caret = { path: [1], offset: 0 };
		await editor.instance.__test.setPathSelection({ anchor: caret, focus: caret });
		await editor.settle();

		expect(takeDevWarnsOf('invariant:restored-caret-focus')).toEqual([]);
	});
});
