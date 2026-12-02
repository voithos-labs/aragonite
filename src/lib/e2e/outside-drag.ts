/**
 * A drag from outside the editor: a chip on the page carrying the given data, dragged by the mouse
 * and dropped at a point. Firefox over WebDriver BiDi sends no `drop`, and Playwright's WebKit on
 * macOS starts no drag (`selection-drag.ts`), so there the chip's events are fired by hand. A fired
 * drop runs no native insert, so on those engines a row proves the editor's listener and no more.
 */
import type { Page } from '@playwright/test';
import { isFirefox, isWebKit } from './browser-engine';
import { isMacOS } from './platform-keys';
import type { Point } from './text-runs';

const CHIP = 'e2e-outside-chip';

/** Drags a page chip whose `dragstart` writes `data` and drops it at `to`, by way of `via` where
 *  given (a fired drag goes straight to `to`). */
export async function dropFromOutside(
	page: Page,
	data: Record<string, string>,
	to: Point,
	via?: Point
): Promise<void> {
	if (isFirefox(page) || (isMacOS && isWebKit(page))) return firedDropFromOutside(page, data, to);
	const from = await addChip(page, data);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + 5, from.y, { steps: 2 });
	if (via) await page.mouse.move(via.x, via.y, { steps: 12 });
	await page.mouse.move(to.x, to.y, { steps: 12 });
	await page.mouse.move(to.x + 1, to.y, { steps: 2 });
	await page.mouse.up();
	await page.evaluate((id) => document.getElementById(id)?.remove(), CHIP);
}

/** Holds a page chip's drag over `to` and reports whether the editor drew its drop caret, then
 *  ends the drag past the editor, or with Escape where it is. Mouse engines only. */
export async function dropCaretOverDrag(
	page: Page,
	data: Record<string, string>,
	to: Point,
	end: 'carried out' | 'escape' = 'carried out'
): Promise<{ during: number; after: number }> {
	const from = await addChip(page, data);
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + 5, from.y, { steps: 2 });
	await page.mouse.move(to.x, to.y, { steps: 12 });
	const during = await page.locator('.drop-caret').count();
	if (end === 'escape') await page.keyboard.press('Escape');
	else await page.mouse.move(from.x, from.y, { steps: 12 });
	await page.mouse.up();
	const after = await page.locator('.drop-caret').count();
	await page.evaluate((id) => document.getElementById(id)?.remove(), CHIP);
	return { during, after };
}

/** A fixed chip at the page's top right, outside the editor. */
async function addChip(page: Page, data: Record<string, string>): Promise<Point> {
	return page.evaluate(
		({ id, data }) => {
			document.getElementById(id)?.remove();
			const chip = document.createElement('div');
			chip.id = id;
			chip.draggable = true;
			chip.textContent = 'chip';
			chip.style.cssText =
				'position:fixed;right:12px;top:60px;padding:6px 12px;background:#cef;z-index:9999';
			chip.addEventListener('dragstart', (e) => {
				for (const [type, value] of Object.entries(data)) e.dataTransfer!.setData(type, value);
			});
			document.body.appendChild(chip);
			const box = chip.getBoundingClientRect();
			return { x: box.left + 10, y: box.top + box.height / 2 };
		},
		{ id: CHIP, data }
	);
}

/** A file a fired drag carries, made in the page with a few bytes. */
export interface DroppedFile {
	name: string;
	type: string;
}

/** The chip's drag fired where the browser fires it (`drop` only after an accepted `dragover`);
 *  no press moves focus, as in a drag from another app or the desktop, where `files` come from. */
export async function firedDropFromOutside(
	page: Page,
	data: Record<string, string>,
	to: Point,
	files: DroppedFile[] = []
): Promise<void> {
	await addChip(page, data);
	await page.evaluate(
		({ id, data, to, files }) => {
			const chip = document.getElementById(id)!;
			const dataTransfer = new DataTransfer();
			for (const { name, type } of files)
				dataTransfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], name, { type }));
			for (const [type, value] of Object.entries(data)) dataTransfer.setData(type, value);
			const init = { bubbles: true, cancelable: true, composed: true, dataTransfer };
			const at = { ...init, clientX: to.x, clientY: to.y };
			chip.dispatchEvent(new DragEvent('dragstart', init));
			const over = document.elementFromPoint(to.x, to.y);
			over?.dispatchEvent(new DragEvent('dragenter', at));
			const accepted = over ? !over.dispatchEvent(new DragEvent('dragover', at)) : false;
			if (over && accepted) over.dispatchEvent(new DragEvent('drop', at));
			chip.dispatchEvent(new DragEvent('dragend', init));
		},
		{ id: CHIP, data, to, files }
	);
	await page.evaluate((id) => document.getElementById(id)?.remove(), CHIP);
}

/** A drag from another app fired over `to`: the page sees no `dragstart` and no `dragend`, only
 *  the drag arriving and its drop where `dragover` was accepted. */
export async function firedDropFromApp(
	page: Page,
	data: Record<string, string>,
	to: Point
): Promise<void> {
	await page.evaluate(
		({ data, to }) => {
			const dataTransfer = new DataTransfer();
			for (const [type, value] of Object.entries(data)) dataTransfer.setData(type, value);
			const init = { bubbles: true, cancelable: true, composed: true, dataTransfer };
			const at = { ...init, clientX: to.x, clientY: to.y };
			const over = document.elementFromPoint(to.x, to.y);
			over?.dispatchEvent(new DragEvent('dragenter', at));
			const accepted = over ? !over.dispatchEvent(new DragEvent('dragover', at)) : false;
			if (over && accepted) over.dispatchEvent(new DragEvent('drop', at));
		},
		{ data, to }
	);
}
