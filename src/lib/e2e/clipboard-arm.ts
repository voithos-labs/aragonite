import { type Page } from '@playwright/test';
import { isChromium } from './browser-engine';

/**
 * How a spec's bytes reach the editor's clipboard handlers, the one clipboard every spec and sim
 * goes through (G4.212). Chromium uses the real system clipboard behind the context's permission
 * grants. WebKit's real clipboard is out of reach of the paste keystroke and refuses page reads, and
 * Firefox refuses a write before a user activation, so there `installClipboard` puts an in-page
 * store behind `navigator.clipboard` and the copy events.
 */
export interface ClipboardArm {
	seed(data: ClipboardPayload): Promise<void>;
	/** The clipboard's text of one type, or '' when the clipboard holds none. */
	read(type?: ClipboardType): Promise<string>;
	/** Every type the clipboard holds, an image's included. */
	types(): Promise<string[]>;
	/** The pixel size of the PNG the clipboard holds; null with none, and always in the in-page
	 *  store, which keeps text alone. */
	pngSize(): Promise<{ width: number; height: number } | null>;
	paste(): Promise<void>;
	waitForContains(expected: string, timeout: number): Promise<void>;
}

export type ClipboardType = 'text/plain' | 'text/html';
/** Plain text, or one string per type for a paste that carries HTML or a picture beside the text;
 *  a picture's string is its PNG in base64. */
export type ClipboardPayload = string | Partial<Record<ClipboardType | 'image/png', string>>;

export function createClipboardArm(page: Page): ClipboardArm {
	return isChromium(page) ? systemClipboard(page) : storeClipboard(page);
}

/** Page-side setup before the first navigation; the `page` fixture runs it for every spec. */
export async function installClipboard(page: Page): Promise<void> {
	if (!isChromium(page)) await page.addInitScript(installClipboardStore);
}

/** Make the page's next clipboard read wait until `releaseClipboardRead`, so a spec can swap the
 *  document while a paste is still reading, with no timing in the spec. */
export async function holdClipboardRead(page: Page): Promise<void> {
	await page.evaluate(() => {
		const held = () =>
			new Promise<string>((resolve) => ((window as any).__releaseClipboardRead = resolve));
		navigator.clipboard.readText = held;
		navigator.clipboard.read = async () => {
			const text = await held();
			return [new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }) })];
		};
	});
}

/** Make the page's next clipboard write fail, as a browser refuses one once the page lost focus. */
export async function refuseNextClipboardWrite(page: Page): Promise<void> {
	await page.evaluate(() => {
		const clipboard = navigator.clipboard;
		const real = clipboard.writeText.bind(clipboard);
		clipboard.writeText = () => {
			clipboard.writeText = real;
			return Promise.reject(new DOMException('Document is not focused.', 'NotAllowedError'));
		};
	});
}

/** Resolve the held clipboard read with `text`. */
export async function releaseClipboardRead(page: Page, text: string): Promise<void> {
	await page.evaluate((t) => (window as any).__releaseClipboardRead(t), text);
}

/** Note, at each clipboard read the page makes, whether a right-click menu is still on the page:
 *  Safari draws its Paste prompt over it. `menuAtClipboardRead` reads the last answer. */
export async function watchClipboardRead(page: Page): Promise<void> {
	await page.evaluate(() => {
		const clipboard = navigator.clipboard;
		for (const name of ['read', 'readText'] as const) {
			const read = clipboard[name].bind(clipboard) as () => Promise<never>;
			clipboard[name] = () => {
				(window as any).__menuAtClipboardRead =
					document.querySelector('.block-menu, .table-action-menu') !== null;
				return read();
			};
		}
	});
}

export function menuAtClipboardRead(page: Page): Promise<boolean | undefined> {
	return page.evaluate(() => (window as any).__menuAtClipboardRead);
}

/** Make every clipboard write the page tries fail, as a webview without clipboard access does;
 *  `refusedClipboardWrites` counts them. */
export async function refuseClipboardWrites(page: Page): Promise<void> {
	await page.evaluate(() => {
		(window as any).__refusedWrites = 0;
		const refused = () => {
			(window as any).__refusedWrites += 1;
			return Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'));
		};
		navigator.clipboard.writeText = refused;
		navigator.clipboard.write = refused;
	});
}

export function refusedClipboardWrites(page: Page): Promise<number> {
	return page.evaluate(() => (window as any).__refusedWrites);
}

/** Make every clipboard read the page tries fail, as a Paste prompt the user dismissed does;
 *  `clipboardReads` counts the reads asked for. */
export async function refuseClipboardReads(page: Page): Promise<void> {
	await page.evaluate(() => {
		(window as any).__clipboardReads = 0;
		const refused = () => {
			(window as any).__clipboardReads += 1;
			return Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError'));
		};
		navigator.clipboard.read = refused;
		navigator.clipboard.readText = refused;
	});
}

export function clipboardReads(page: Page): Promise<number> {
	return page.evaluate(() => (window as any).__clipboardReads);
}

/** Take `navigator.clipboard.read` away, as a browser that offers `readText` alone has it. */
export async function dropClipboardRead(page: Page): Promise<void> {
	await page.evaluate(() =>
		Object.defineProperty(navigator.clipboard, 'read', { value: undefined, configurable: true })
	);
}

// ── A paste event carrying data ─────────────────────────────────────────────

export interface PastedFile {
	name: string;
	type: string;
	base64?: string;
}

export interface PasteInit {
	/** One string per type, as `DataTransfer.setData`. */
	entries?: Partial<Record<ClipboardType, string>>;
	/** Each file holds a PNG's signature alone, or the bytes `base64` spells. */
	files?: PastedFile[];
	/** The element the event lands on: the focused one, the body, or the first match of a selector. */
	at?: 'focused' | 'body' | { selector: string };
	/** Drop the live selection just before dispatch, as the browser does past a widget it cannot enter. */
	clearSelection?: boolean;
}

/**
 * Fire a `paste` carrying `entries` and `files` at the editor's real paste entry. The data is set
 * on the event after construction because Firefox drops `clipboardData` from the constructor.
 */
export async function dispatchPaste(page: Page, init: PasteInit): Promise<void> {
	await page.evaluate(({ entries = {}, files = [], at = 'focused', clearSelection = false }) => {
		const target =
			at === 'focused'
				? (document.activeElement as HTMLElement | null)
				: at === 'body'
					? document.body
					: document.querySelector<HTMLElement>(at.selector);
		if (!target) throw new Error('paste: no element to paste into');
		const data = new DataTransfer();
		for (const file of files) {
			const bytes = file.base64 && Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
			const held = bytes || new Uint8Array([137, 80, 78, 71]);
			data.items.add(new File([held], file.name, { type: file.type }));
		}
		for (const [type, text] of Object.entries(entries)) data.setData(type, text);
		const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
		Object.defineProperty(event, 'clipboardData', { value: data });
		if (clearSelection) window.getSelection()?.removeAllRanges();
		target.dispatchEvent(event);
	}, init);
}

// ── Chromium: the system clipboard ──────────────────────────────────────────

function systemClipboard(page: Page): ClipboardArm {
	return {
		async seed(data: ClipboardPayload): Promise<void> {
			if (typeof data === 'string') {
				await page.evaluate((t) => navigator.clipboard.writeText(t), data);
				return;
			}
			await page.evaluate(async (entries) => {
				const bytes = (text: string, type: string) =>
					type.startsWith('image/') ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0)) : text;
				const blobs = Object.fromEntries(
					Object.entries(entries).map(([type, text]) => [
						type,
						new Blob([bytes(text, type)], { type })
					])
				);
				await navigator.clipboard.write([new ClipboardItem(blobs)]);
			}, data);
		},
		read(type: ClipboardType = 'text/plain'): Promise<string> {
			if (type === 'text/plain') return page.evaluate(() => navigator.clipboard.readText());
			return page.evaluate(async (t) => {
				for (const item of await navigator.clipboard.read()) {
					if (item.types.includes(t)) return (await item.getType(t)).text();
				}
				return '';
			}, type);
		},
		types(): Promise<string[]> {
			return page.evaluate(async () =>
				(await navigator.clipboard.read()).flatMap((item) => [...item.types])
			);
		},
		pngSize() {
			return page.evaluate(async () => {
				for (const item of await navigator.clipboard.read()) {
					if (!item.types.includes('image/png')) continue;
					const bitmap = await createImageBitmap(await item.getType('image/png'));
					return { width: bitmap.width, height: bitmap.height };
				}
				return null;
			});
		},
		async paste(): Promise<void> {
			await page.keyboard.press('ControlOrMeta+v');
		},
		async waitForContains(expected: string, timeout: number): Promise<void> {
			await page.waitForFunction(
				async (e) => (await navigator.clipboard.readText()).includes(e),
				expected,
				{ timeout, polling: 32 }
			);
		}
	};
}

// ── WebKit and Firefox: the in-page store ───────────────────────────────────

type Store = Record<string, string>;

/** Runs in the page: `__e2eClipboard` holds one string per type (a picture's in base64), read and
 *  written by the editor's `navigator.clipboard` calls and its copy and cut events alike. */
function installClipboardStore(): void {
	const w = window as unknown as { __e2eClipboard: Store };
	w.__e2eClipboard = {};
	const picture = (type: string) => type.startsWith('image/');
	const clipboard = {
		readText: async () => w.__e2eClipboard['text/plain'] ?? '',
		writeText: async (text: string) => {
			w.__e2eClipboard = { 'text/plain': String(text) };
		},
		write: async (items: ClipboardItem[]) => {
			const next: Store = {};
			for (const item of items) {
				for (const type of item.types) {
					const blob = await item.getType(type);
					let base64 = '';
					if (picture(type))
						for (const byte of new Uint8Array(await blob.arrayBuffer()))
							base64 += String.fromCharCode(byte);
					next[type] = picture(type) ? btoa(base64) : await blob.text();
				}
			}
			w.__e2eClipboard = next;
		},
		read: async () => {
			const entries = Object.entries(w.__e2eClipboard);
			if (entries.length === 0) return [];
			const blobs = entries.map(([type, text]) => {
				const bytes = picture(type) ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0)) : text;
				return [type, new Blob([bytes], { type })];
			});
			return [new ClipboardItem(Object.fromEntries(blobs))];
		}
	};
	Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });

	// Window bubble runs after every handler in the document, so the editor has written first.
	const record = (e: ClipboardEvent) => {
		if (e.defaultPrevented) {
			const data = e.clipboardData;
			w.__e2eClipboard = Object.fromEntries((data?.types ?? []).map((t) => [t, data!.getData(t)]));
			return;
		}
		// An event nobody prevented copies the selection after the listeners, as the browser does,
		// and over a caret copies nothing.
		const field = document.activeElement;
		const inField = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
		const collapsed = inField
			? field.selectionStart === field.selectionEnd
			: (window.getSelection()?.isCollapsed ?? true);
		if (collapsed) return;
		const text = inField
			? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)
			: (window.getSelection()?.toString() ?? '');
		w.__e2eClipboard = { 'text/plain': text };
	};
	window.addEventListener('copy', record);
	window.addEventListener('cut', record);
}

function storeClipboard(page: Page): ClipboardArm {
	return {
		async seed(data: ClipboardPayload): Promise<void> {
			const store: Store = typeof data === 'string' ? { 'text/plain': data } : { ...data };
			await page.evaluate((s) => {
				(window as unknown as { __e2eClipboard: Store }).__e2eClipboard = s;
			}, store);
		},
		read(type: ClipboardType = 'text/plain'): Promise<string> {
			return page.evaluate(
				(t) => (window as unknown as { __e2eClipboard?: Store }).__e2eClipboard?.[t] ?? '',
				type
			);
		},
		pngSize: async () => null,
		types(): Promise<string[]> {
			return page.evaluate(() =>
				Object.keys((window as unknown as { __e2eClipboard?: Store }).__e2eClipboard ?? {})
			);
		},
		async paste(): Promise<void> {
			const held = await page.evaluate(
				() => (window as unknown as { __e2eClipboard?: Store }).__e2eClipboard ?? {}
			);
			const entries: Store = {};
			const files: PastedFile[] = [];
			for (const [type, text] of Object.entries(held)) {
				if (type.startsWith('image/')) files.push({ name: 'image.png', type, base64: text });
				else entries[type] = text;
			}
			await dispatchPaste(page, { entries, files });
		},
		async waitForContains(expected: string, timeout: number): Promise<void> {
			await page.waitForFunction(
				(e) =>
					(
						(window as unknown as { __e2eClipboard?: Store }).__e2eClipboard?.['text/plain'] ?? ''
					).includes(e),
				expected,
				{ timeout, polling: 32 }
			);
		}
	};
}
