/**
 * Every write the editor makes to the system clipboard, and its reads outside a paste event. A copy
 * puts plain Markdown on the clipboard for every other app, less the hidden sides a plugin's wrap
 * keeps to the editor, and beside it the editor's own entry, as a type of its own and as an in-memory
 * copy matched by that text (a paste reads it back). A copy of one picture then puts the picture
 * beside its Markdown where the engine takes it, and the menu's "Copy image" puts the picture
 * alone. A refused call (a webview without clipboard access, a denied permission) changes nothing,
 * and so does a copy with no text in it, as a browser's copy over a caret does.
 */

import { rendered } from '../rendered';
import { normalizeLineEndings, trimTrailingLineEnding } from '../core/lines';

/** The clipboard type the editor's own entry travels as; other apps read the text alone. */
export const OWN_CLIPBOARD_TYPE = 'application/x-aragonite-range';

const clipboardHtml = (html: string): string =>
	`<meta name="generator" content="aragonite">${html}`;

/** What one copy writes: its text, the HTML table a rectangle of cells adds, and the editor's own
 *  entry for a copied range. */
export interface ClipboardWrite {
	text: string;
	html?: string;
	own?: string;
	/** A copy of one picture: starts encoding it, for the write that follows the event's own. */
	picture?: () => PictureParts;
}

/** A picture as its write takes it: the PNG and the `<img>` HTML showing it, both still encoding. */
export interface PictureParts {
	png: Promise<Blob>;
	html: Promise<string>;
}

/** The attribute that marks the `<img>` of a copy the editor wrote, which carries no type of its
 *  own: a paste that finds it takes the copy's text, never its picture. */
const COPY_MARK = 'data-aragonite-copy';

/** What one paste read: its text with LF line endings, whether it goes in as plain text, the
 *  editor's own entry where the clipboard holds one, and everything else the clipboard carried. */
export interface ClipboardRead {
	text: string;
	plain: boolean;
	own?: string;
	/** Whether the plugins' paste rewrites read it: a clipboard's text always. */
	asksRewrites: boolean;
	/** Every string type of a paste event's data, as written. */
	types: Readonly<Record<string, string>>;
	files: readonly File[];
}

/** The last text the editor put on the clipboard, with its HTML, the entry that went with it, and
 *  the count of the write that put it there. */
let lastWrite: (Omit<ClipboardWrite, 'picture'> & { begun: number }) | null = null;

/** Counts the writes begun, so an older picture never stands over a newer write. */
let writesBegun = 0;

// The editor's own entry is matched by its text, so with no text it pastes nothing back.
const holdsNothing = (write: ClipboardWrite): boolean => write.text === '' && !write.picture;

const wrote = (write: ClipboardWrite, begun: number): void => {
	lastWrite = { text: write.text, html: write.html, own: write.own, begun };
};

/** A drag that started inside an editor on this page, as every editor reads it at a drop. */
export interface EditorDrag {
	root: HTMLElement;
	/** Takes the dragged text out of the editor it came from, once a drop elsewhere moved it. */
	remove?(): Promise<unknown>;
}

let editorDrag: { drag: EditorDrag; start: Event } | null = null;

/** Notes `drag`, begun by the `dragstart` event `start`, as the editor drag in flight; null once
 *  it ended. */
export function noteEditorDrag(drag: EditorDrag | null, start?: Event): void {
	editorDrag = drag && start ? { drag, start } : null;
}

/** The editor drag in flight; none where the page cancelled its start, so no drag followed. */
export function editorDragInFlight(): EditorDrag | null {
	return editorDrag && !editorDrag.start.defaultPrevented ? editorDrag.drag : null;
}

/** A paste event's clipboard, read whole before the handler first waits; `plain` where the
 *  paste's own chord asked for plain text. */
export function readPasteEvent(e: ClipboardEvent, plain = false): ClipboardRead {
	const data = e.clipboardData;
	const types = typesOf(data);
	const text = normalizeLineEndings(types['text/plain'] ?? '');
	const own = types[OWN_CLIPBOARD_TYPE] || ownEntryFor(text);
	return clipOf(text, plain, own, types, Array.from(data?.files ?? []));
}

/** A drop's data as a paste reads it. The editor's own entry comes from its own type alone, since
 *  dropped text that matches the last copy is not that copy. */
export function readDropEvent(e: DragEvent): ClipboardRead {
	const data = e.dataTransfer;
	const types = typesOf(data);
	const text = normalizeLineEndings(types['text/plain'] ?? '');
	// A picture dragged off a page carries its address as text, and a `data:` one is no text to show.
	const shown = /^data:image\//i.test(text.trim()) ? '' : text;
	return clipOf(shown, false, types[OWN_CLIPBOARD_TYPE], types, Array.from(data?.files ?? []));
}

/** Whether a drag carries what the editor takes as a paste: text or the editor's own entry, or,
 *  where the host imports images, an image file. Any other file stays the host's. */
export function dropCarries(data: DataTransfer | null, importsImages: boolean): boolean {
	const types = data?.types ?? [];
	if (!types.includes('Files')) {
		return ['text/plain', 'text/html', OWN_CLIPBOARD_TYPE].some((type) => types.includes(type));
	}
	const items = Array.from(data?.items ?? []);
	return (
		importsImages && items.some((item) => item.kind === 'file' && item.type.startsWith('image/'))
	);
}

/** A menu's read, every text type and picture as a paste event's, the text alone for plain; null
 *  when refused. It waits for a closing menu to leave, since Safari draws its Paste prompt over it. */
export async function readClipboard(plain = false): Promise<ClipboardRead | null> {
	await rendered();
	const types: Record<string, string> = {};
	const files: File[] = [];
	try {
		// Safari and Firefox prompt at each read, so `readText` stands in only where `read` is missing.
		if (!navigator.clipboard.read) types['text/plain'] = await navigator.clipboard.readText();
		else
			for (const item of await navigator.clipboard.read())
				for (const type of item.types) {
					const picture = type.startsWith('image/');
					if (plain ? type !== 'text/plain' : !picture && !type.startsWith('text/')) continue;
					const blob = await item.getType(type);
					if (picture) files.push(new File([blob], `image.${type.slice(6)}`, { type }));
					else types[type] ??= await blob.text();
				}
	} catch {
		return null;
	}
	const text = normalizeLineEndings(types['text/plain'] ?? '');
	return clipOf(text, plain, ownEntryFor(text), types, files);
}

/** Text a caller hands over as a paste would bring it, with no clipboard read and no entry;
 *  `asksRewrites` is false for Markdown a program inserts itself. */
export const scriptedClip = (
	text: string,
	asksRewrites: boolean,
	plain = false
): ClipboardRead => ({
	text: normalizeLineEndings(text),
	plain,
	asksRewrites,
	types: {},
	files: []
});

function clipOf(
	text: string,
	plain: boolean,
	own: string | undefined,
	types: Record<string, string> = {},
	files: File[] = []
): ClipboardRead {
	return { text, plain, ...(own && { own }), asksRewrites: true, types, files };
}

function typesOf(data: DataTransfer | null): Record<string, string> {
	return Object.fromEntries((data?.types ?? []).map((type) => [type, data!.getData(type)]));
}

/** Whether `write` went into a copy or cut event's clipboard, the editor's own entry included; a
 *  picture then replaces it where the engine takes that write, and a refusal leaves the event's own. */
export function writeClipboardEvent(e: ClipboardEvent, write: ClipboardWrite): boolean {
	if (holdsNothing(write)) return false;
	const begun = ++writesBegun;
	if (e.clipboardData) writeTransfer(e.clipboardData, write);
	wrote(write, begun);
	if (write.picture && clipboardTakesPictures()) {
		const { png, html } = write.picture();
		const marked = html.then((tag) => tag.replace(/^<img /, `<img ${COPY_MARK}="" `));
		void writePicture(png, marked, write.text);
	}
	return true;
}

/** Writes `write` into `data`, a copy event's clipboard or a drag's: its text, its HTML and the
 *  editor's own entry. */
export function writeTransfer(data: DataTransfer, write: ClipboardWrite): void {
	data.setData('text/plain', write.text);
	if (write.html) data.setData('text/html', clipboardHtml(write.html));
	if (write.own) data.setData(OWN_CLIPBOARD_TYPE, write.own);
}

/** Whether `write` reached the clipboard outside a copy event, inside the press's click. The async
 *  clipboard refuses a whole write holding a type of the editor's own, so the entry stays in memory. */
export async function writeClipboardPayload(write: ClipboardWrite): Promise<boolean> {
	if (holdsNothing(write)) return false;
	const begun = ++writesBegun;
	if (typeof ClipboardItem !== 'function') return writeClipboardText(write);
	const items = itemsOf(write);
	try {
		await writeItems(items);
	} catch {
		return false;
	}
	wrote(write, begun);
	return true;
}

/** Whether the clipboard takes a picture from a click: a PNG and HTML, through the async API. */
export function clipboardTakesPictures(): boolean {
	if (typeof ClipboardItem !== 'function') return false;
	return ClipboardItem.supports?.('image/png') ?? true;
}

/** Whether a picture reached the clipboard inside the press's click: its PNG and its HTML, and no
 *  text, so the apps that paste pictures take the picture. */
export async function writeClipboardPicture(picture: PictureParts): Promise<boolean> {
	if (!clipboardTakesPictures()) return false;
	writesBegun++;
	if (!(await writePicture(picture.png, picture.html))) return false;
	lastWrite = null;
	return true;
}

function itemsOf(write: Omit<ClipboardWrite, 'picture'>): Record<string, Blob> {
	const items: Record<string, Blob> = { 'text/plain': blob(write.text, 'text/plain') };
	if (write.html) items['text/html'] = blob(clipboardHtml(write.html), 'text/html');
	return items;
}

const writeItems = (items: Record<string, Blob>): Promise<void> =>
	navigator.clipboard.write([new ClipboardItem(items)]);

/** Whether `read` is a clipboard the editor wrote: its own entry, or the mark on its picture copy. */
export function isEditorCopy(read: ClipboardRead): boolean {
	return read.own !== undefined || (read.types['text/html'] ?? '').includes(`${COPY_MARK}=`);
}

/** Whether the picture stands. Built at once, since Safari takes a write only while the gesture
 *  lasts; a write begun since fails its parts, or is put back once the picture lands over it. */
async function writePicture(png: Promise<Blob>, html: Promise<string>, text?: string) {
	const begun = writesBegun;
	const current = (part: Promise<Blob>) =>
		part.then((file) => {
			if (writesBegun !== begun) throw new Error('a newer copy');
			return file;
		});
	const parts: Record<string, Promise<Blob> | Blob> = {
		'image/png': current(png),
		'text/html': current(html.then((tag) => blob(clipboardHtml(tag), 'text/html')))
	};
	if (text !== undefined) parts['text/plain'] = blob(text, 'text/plain');
	// An engine that refuses the write may never read the parts, whose failure is then nobody's.
	for (const part of Object.values(parts)) if (part instanceof Promise) part.catch(() => {});
	try {
		await navigator.clipboard.write([new ClipboardItem(parts)]);
	} catch {
		return false;
	}
	if (writesBegun === begun) return true;
	if (lastWrite && lastWrite.begun > begun) writeItems(itemsOf(lastWrite)).catch(() => {});
	return false;
}

/** A block's text on the clipboard (its Markdown, or a fence's code) without its closing line
 *  ending, so every route that copies one writes the same text; an own entry stays in memory. */
export function copyBlockToClipboard(write: ClipboardWrite): Promise<boolean> {
	return writeClipboardText({ ...write, text: trimTrailingLineEnding(write.text) });
}

/** The editor's own entry for clipboard text the editor wrote last, compared with LF line endings
 *  on both sides, since the system may rewrite them; undefined for any other text. */
export function ownEntryFor(text: string): string | undefined {
	return lastWrite && normalizeLineEndings(lastWrite.text) === text ? lastWrite.own : undefined;
}

async function writeClipboardText(write: ClipboardWrite): Promise<boolean> {
	if (holdsNothing(write)) return false;
	const begun = ++writesBegun;
	try {
		await navigator.clipboard.writeText(write.text);
	} catch {
		return false;
	}
	wrote(write, begun);
	return true;
}

const blob = (value: string, type: string) => new Blob([value], { type });
