/** What a block or widget drawn by a renderer (KaTeX, mermaid) shows when the renderer is missing
 *  or fails: the typed source, in the editor's code font. */

/** The typed source in the code font, with `message` on hover: what a view drawn by a renderer
 *  shows in its place. Styled inline, since it can land where no plugin sheet loads. */
export function renderSourceFallback(source: string, message: string): HTMLElement {
	const span = document.createElement('span');
	span.textContent = source;
	span.title = message;
	span.style.fontFamily = 'var(--font-code, ui-monospace, monospace)';
	span.style.fontSize = '0.9em';
	span.style.cursor = 'help';
	return span;
}
