/**
 * The clipboard rows a menu offers: cut and copy as Ctrl+C would write them, and paste as the
 * clipboard's text handed to the editor's paste entry, as Markdown or as plain text. Run a row
 * inside its press's click.
 */

import {
	readClipboard,
	scriptedClip,
	writeClipboardPayload,
	type ClipboardWrite
} from '../../browser/clipboard';
import type { AimedPaste } from '../editor-root/paste';
import type { RawRange } from '../../browser/offsets';
import type { MenuIconName } from '../../menu-icons';

export type ClipboardAction = 'cut' | 'copy' | 'paste' | 'paste-plain';

/** A clipboard row's words and glyph, the same in every menu that offers it. */
export interface ClipboardRow {
	action: ClipboardAction;
	label: string;
	icon: MenuIconName;
}

const ROWS: Record<ClipboardAction, ClipboardRow> = {
	cut: { action: 'cut', label: 'Cut', icon: 'scissors' },
	copy: { action: 'copy', label: 'Copy', icon: 'copy' },
	paste: { action: 'paste', label: 'Paste', icon: 'clipboard' },
	'paste-plain': { action: 'paste-plain', label: 'Paste as plain text', icon: 'type' }
};

/** The rows for `actions`, in that order. */
export function clipboardRows(actions: readonly ClipboardAction[]): ClipboardRow[] {
	return actions.map((action) => ROWS[action]);
}

/** What a Cut or Copy of the range the editor holds writes, and the removal a Cut runs after. */
export interface MenuTake {
	write: ClipboardWrite;
	remove(): Promise<void>;
}

/** What a menu's clipboard rows act through. */
export interface MenuClipboard {
	/** The range the editor holds (`EditorRootClipboard.takeForMenu`), or null for a range the
	 *  browser holds, which its own command copies. */
	take(): MenuTake | null;
	/** A Paste aimed now at the editor's caret or range; null with neither. */
	pasteTarget(): AimedPaste | null;
	/** What a copy of `range` of the text block at `path` writes, as Ctrl+C there writes it. */
	copyOf(path: readonly number[], range: RawRange): ClipboardWrite | null;
}

export async function runClipboardAction(
	action: ClipboardAction,
	clipboard: MenuClipboard
): Promise<void> {
	switch (action) {
		case 'cut':
		case 'copy': {
			if (copyStepTookCommand(action)) return;
			// WebKit's command fires nothing over the lone caret under a range the editor holds.
			const taken = clipboard.take();
			if (!taken) return;
			// A refused write changes nothing, so a Cut whose write was refused keeps its range.
			if ((await writeClipboardPayload(taken.write)) && action === 'cut') await taken.remove();
			return;
		}
		case 'paste':
		case 'paste-plain': {
			const paste = clipboard.pasteTarget();
			if (!paste) return;
			// Answered even when empty, so the paste lets go of the place it holds; it writes nothing.
			const clip = (await readClipboard(action === 'paste-plain')) ?? scriptedClip('', false);
			await paste(clip);
		}
	}
}

// The browser's own command first: its event carries the clipboard with no permission asked, so a
// frame without one still copies. Every editor copy step cancels the event it writes into.
function copyStepTookCommand(action: 'cut' | 'copy'): boolean {
	let heard = null as Event | null;
	const listen = (e: Event) => void (heard = e);
	document.addEventListener(action, listen, true);
	try {
		document.execCommand(action);
	} finally {
		document.removeEventListener(action, listen, true);
	}
	return heard?.defaultPrevented ?? false;
}
