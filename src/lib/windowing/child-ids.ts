/**
 * Which block each windowed child's element is, so a list finds the focused block by id: a path
 * read off the page lags the render that renumbers a list. Keyed by element, so editors side by
 * side never read each other's.
 */
const idByEl = new WeakMap<Element, string>();

export function noteChildEl(el: Element, id: string): void {
	idByEl.set(el, id);
}

/** The ids of every windowed block holding `el`, innermost first; null when none does. */
export function idsHolding(el: Element): readonly string[] | null {
	const ids: string[] = [];
	for (let at: Element | null = el; at; at = at.parentElement) {
		const id = idByEl.get(at);
		if (id !== undefined) ids.push(id);
	}
	return ids.length > 0 ? ids : null;
}
