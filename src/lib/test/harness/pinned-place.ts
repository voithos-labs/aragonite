/**
 * Where an element `view.pin` holds is, read back as bytes in jsdom, which lays nothing out:
 * `drawEveryCharacter` gives each character a box of its own, and `pinnedAt` names the bytes whose
 * caret stands where the element does.
 */
import { vi } from 'vitest';
import type { Editor } from '#lib/schema/plugin-unit.js';

/** Each block's text on a line of its own, ten px a character; `vi.restoreAllMocks` undoes it. */
export function drawEveryCharacter(): void {
	const box = function (this: Range): DOMRect {
		const node = this.startContainer;
		const block = (node instanceof Element ? node : node.parentElement)?.closest(
			'[data-block-path]'
		);
		if (!block) return new DOMRect();
		const before = document.createRange();
		before.setStart(block, 0);
		before.setEnd(node, this.startOffset);
		const hosts = [...document.querySelectorAll('[data-block-path]')];
		return new DOMRect(before.toString().length * 10, hosts.indexOf(block) * 100 + 100, 0, 16);
	};
	vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(box);
	vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
		return [box.call(this)] as unknown as DOMRectList;
	});
}

/** The bytes whose caret stands where `el` does; `'hidden'` or `'off'` where it shows at none. */
export function pinnedAt(editor: Editor, el: HTMLElement): number[] | 'hidden' | 'off' {
	if (!el.isConnected) return 'off';
	if (el.style.visibility === 'hidden') return 'hidden';
	const bytes = Array.from({ length: editor.doc.text.length + 1 }, (_, at) => at);
	return bytes.filter((at) => {
		const caret = editor.view.caretBoxAt(at);
		return caret && el.style.left === `${caret.left}px` && el.style.top === `${caret.top}px`;
	});
}
