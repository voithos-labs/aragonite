/**
 * Files dragged from the desktop over the page, through Chromium's own drag (CDP): `files` reads
 * empty until the drop, as a real one does. The files are written to disk for the browser to read.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { Point } from './text-runs';

/** A PNG's signature alone: enough for a file the editor only hands to the host's import. */
const PNG_HEAD = Buffer.from([137, 80, 78, 71]);

/** A drag carrying files named `names`, each holding `bytes`. */
export async function desktopDrag(page: Page, names = ['n.png'], bytes = PNG_HEAD) {
	// Not the test's output folder: the browser drags nothing from a path a test title spells.
	const dir = mkdtempSync(join(tmpdir(), 'drop-'));
	const files = names.map((name) => {
		const path = join(dir, name);
		writeFileSync(path, bytes);
		return path;
	});
	const cdp = await page.context().newCDPSession(page);
	const data = { items: [], files, dragOperationsMask: 1 };
	const send = (type: 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel', { x, y }: Point) =>
		cdp.send('Input.dispatchDragEvent', { type, x, y, data });
	let entered = false;
	return {
		async over(at: Point) {
			if (!entered) await send('dragEnter', at);
			entered = true;
			await send('dragOver', at);
		},
		drop: (at: Point) => send('drop', at),
		cancel: (at: Point) => send('dragCancel', at)
	};
}
