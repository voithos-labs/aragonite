// The harness's log of a real drag made outside any test driver, on for `?dragLog=<url>`. Each
// drag event reaching the editor goes to the collector at `<url>` as the page saw it and as the
// editor answered it; the document's bytes follow each edit, and the page's place on the screen
// follows each load and resize, so a script posting the operating system's own events can aim.
// The CI workflow `real-file-drag.yml` reads it.
import type { PastedImage } from '#lib';

/** One drag event as the page saw it: `taken` is the editor's `preventDefault`, and `caret`
 *  the drop caret standing in the page when the event arrived, in the event's own coordinates. */
export interface DragRecord {
	kind: 'drag';
	event: string;
	isTrusted: boolean;
	types: string[];
	items: { kind: string; type: string }[];
	files: number;
	taken: boolean;
	caret: Box | null;
	x: number;
	y: number;
}

interface Box {
	x: number;
	y: number;
	height: number;
}

/** Where the page and the word to drop on sit: `target` in screen points, for the script that
 *  aims, and `aim` in the page's own, to read against a drop caret. */
export interface PlaceRecord {
	kind: 'place';
	userAgent: string;
	target: { x: number; y: number } | null;
	aim: Box | null;
	window: { x: number; y: number; width: number; height: number };
}

export interface DocRecord {
	kind: 'doc';
	text: string;
}

/** A file the editor handed the host's image import. */
export interface ImportRecord {
	kind: 'import';
	mimeType: string;
	name: string | null;
	bytes: number;
}

export type DragLogRecord = DragRecord | PlaceRecord | DocRecord | ImportRecord;

/** The document the log loads: one paragraph, its middle word the drop's aim. */
export const DRAG_LOG_DOCUMENT = '# A real drag\n\nDrop the picture on this aim word, please.\n';
const AIM_WORD = 'aim';

const sendTo = (url: string, record: DragLogRecord) =>
	// A beacon survives the page navigating away, which a browser does with a file drop it keeps.
	navigator.sendBeacon(url, JSON.stringify(record));

/** The host's image import for a logged page: it logs the file and lands it as a picture. */
export const logImport =
	(url: string) =>
	async (image: PastedImage): Promise<string> => {
		const name = image.suggestedName ?? null;
		sendTo(url, { kind: 'import', mimeType: image.mimeType, name, bytes: image.blob.size });
		return `![${name ?? 'picture'}](${name ?? 'picture.png'})`;
	};

/** What a drag event carries, read while the event is live (the items go once it ends). */
export function readDrag(e: DragEvent, taken: boolean, caret: Box | null): DragRecord {
	const data = e.dataTransfer;
	return {
		kind: 'drag',
		event: e.type,
		isTrusted: e.isTrusted,
		types: Array.from(data?.types ?? []),
		items: Array.from(data?.items ?? []).map((item) => ({ kind: item.kind, type: item.type })),
		files: data?.files.length ?? 0,
		taken,
		caret,
		x: e.clientX,
		y: e.clientY
	};
}

/** The aim word's middle in screen points: the page's own origin on the screen, plus the
 *  browser's frame, taken as all above the page and split evenly at its sides. */
export function readPlace(page: Window, aim: DOMRect | null): PlaceRecord {
	const left = page.screenX + (page.outerWidth - page.innerWidth) / 2;
	const top = page.screenY + page.outerHeight - page.innerHeight;
	return {
		kind: 'place',
		userAgent: page.navigator.userAgent,
		target: aim && {
			x: Math.round(left + aim.left + aim.width / 2),
			y: Math.round(top + aim.top + aim.height / 2)
		},
		aim: aim && box(aim),
		window: {
			x: page.screenX,
			y: page.screenY,
			width: page.outerWidth,
			height: page.outerHeight
		}
	};
}

const box = (rect: DOMRect): Box => ({
	x: Math.round(rect.left),
	y: Math.round(rect.top),
	height: Math.round(rect.height)
});

function aimRect(root: Element): DOMRect | null {
	const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const at = node.textContent?.indexOf(` ${AIM_WORD} `) ?? -1;
		if (at < 0) continue;
		const range = root.ownerDocument.createRange();
		range.setStart(node, at + 1);
		range.setEnd(node, at + 1 + AIM_WORD.length);
		return range.getBoundingClientRect();
	}
	return null;
}

interface DragLogDeps {
	url: string;
	/** Read at each event: the editor may redraw its root after the log starts. */
	root: () => Element | null;
	text: () => string;
	onEdit: (heard: () => void) => () => void;
}

/** Starts the log; the returned function stops it. */
export function installDragLog({ url, root, text, onEdit }: DragLogDeps): () => void {
	const page = window;
	const send = (record: DragLogRecord) => sendTo(url, record);
	const seen = new WeakMap<Event, Box | null>();
	// The capture side notes the drop caret before the editor answers; the bubble side reads the
	// answer, after every listener in the page has run.
	const before = (e: Event) => {
		const editor = root();
		if (!editor?.contains(e.target as Node)) return;
		const caret = editor.querySelector('.drop-caret');
		seen.set(e, caret && box(caret.getBoundingClientRect()));
	};
	const after = (e: Event) => {
		const caret = seen.get(e);
		if (caret !== undefined) send(readDrag(e as DragEvent, e.defaultPrevented, caret));
	};
	const place = () => {
		const editor = root();
		send(readPlace(page, editor && aimRect(editor)));
	};
	const events = ['dragenter', 'dragover', 'dragleave', 'drop'];
	for (const type of events) {
		page.addEventListener(type, before, true);
		page.addEventListener(type, after);
	}
	page.addEventListener('resize', place);
	const stopEdits = onEdit(() => send({ kind: 'doc', text: text() }));
	place();
	send({ kind: 'doc', text: text() });
	return () => {
		for (const type of events) {
			page.removeEventListener(type, before, true);
			page.removeEventListener(type, after);
		}
		page.removeEventListener('resize', place);
		stopEdits();
	};
}
