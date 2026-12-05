/**
 * TEMPORARY macOS probe, dropped before merge: logs every keydown, beforeinput and input the page
 * sees, with its target and the focused element, so a failing assertion can print the sequence.
 */

import type { Page } from '@playwright/test';

export async function armInputLog(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as { __probeLog: string[]; __probeArmed?: boolean };
		w.__probeLog = [];
		if (w.__probeArmed) return;
		w.__probeArmed = true;
		const where = (n: EventTarget | null): string => {
			if (!(n instanceof Element)) return String(n);
			const block = n.closest('[data-block-path]')?.getAttribute('data-block-path') ?? '-';
			const editable = (n as HTMLElement).isContentEditable ? ' ce' : '';
			return `${n.tagName.toLowerCase()}${editable}@${block}`;
		};
		const note = (phase: string) => (e: Event) => {
			const k = e as KeyboardEvent;
			const i = e as InputEvent;
			const what =
				e.type === 'keydown'
					? `${k.metaKey ? 'Meta+' : ''}${k.ctrlKey ? 'Ctrl+' : ''}${k.shiftKey ? 'Shift+' : ''}${k.key}`
					: i.inputType;
			const depth = (window as any).__test?.undoDepth?.();
			w.__probeLog.push(
				`${phase} ${e.type} ${what} target=${where(e.target)} active=${where(document.activeElement)} prevented=${e.defaultPrevented} depth=${depth}`
			);
		};
		for (const type of ['keydown', 'beforeinput', 'input']) {
			window.addEventListener(type, note('cap'), true);
			window.addEventListener(type, note('bub'));
		}
	});
}

export async function readInputLog(page: Page): Promise<string> {
	return page.evaluate(() =>
		((window as unknown as { __probeLog?: string[] }).__probeLog ?? []).join('\n')
	);
}
