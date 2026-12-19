// Page expressions that log what a keyboard sends the harness: every keydown, beforeinput, input
// and composition event at the document, and each move of the page's selection, with the editor's
// selection and the page's at that
// moment, read before the editor's own handlers run. The probes read it; it judges nothing.
// A DOM point reads as its block path and the text offset inside its editable (`[1]:4`).

// Room for a held key's repeats; past it the log keeps only the phase marks.
export const INPUT_LOG_LIMIT = 400;

export const START_INPUT_LOG = `(() => {
	window.__inputLog?.abort.abort();
	const abort = new AbortController();
	const started = performance.now();
	const json = JSON.stringify;
	const span = (a, b) => (a === b ? a : a + '..' + b);
	const at = (node, offset) => {
		if (!node) return null;
		const el = node.nodeType === 1 ? node : node.parentElement;
		const path = el?.closest('[data-block-path]')?.dataset.blockPath ?? '-';
		const editable = el?.closest('[contenteditable="true"]');
		if (!editable) return path + ':<' + el?.tagName.toLowerCase() + '>' + offset;
		const range = document.createRange();
		range.setStart(editable, 0);
		range.setEnd(node, offset);
		return path + ':' + range.toString().length;
	};
	const editor = () => {
		const s = window.__test.getSelection();
		const gap = window.__test.getGapCaret?.();
		const point = (p) => json(p.path) + ':' + p.offset;
		return (
			(s ? span(point(s.anchor), point(s.focus)) : 'none') +
			(window.__test.ownsRange?.() ? ' own' : '') +
			(gap ? ' gap ' + json(gap.parentPath) + '/' + gap.index : '')
		);
	};
	const dom = () => {
		const s = document.getSelection();
		if (!s || s.rangeCount === 0) return 'none';
		return span(at(s.anchorNode, s.anchorOffset), at(s.focusNode, s.focusOffset));
	};
	const active = () => {
		const el = document.activeElement;
		if (!el) return 'none';
		const cls = String(el.className || '').split(' ')[0];
		const path = el.closest('[data-block-path]')?.dataset.blockPath;
		return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (path ? ' ' + path : '');
	};
	const events = [];
	let source = window.__test.getSource();
	let focused = active();
	let lastDom = dom();
	const types = ['keydown', 'beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend', 'selectionchange'];
	for (const type of types)
		document.addEventListener(type, (e) => {
			if (events.length >= ${INPUT_LOG_LIMIT}) return;
			// A keyboard moves the page's selection with no input event, so only a move is logged.
			if (type === 'selectionchange' && dom() === lastDom) return;
			const row = { t: type, ms: Math.round(performance.now() - started) };
			if (type === 'keydown') Object.assign(row, { key: e.key, keyCode: e.keyCode });
			if (e.isComposing) row.composing = true;
			if (e.inputType !== undefined) row.inputType = e.inputType;
			if (e.data !== undefined && e.data !== null) row.data = e.data;
			if (type === 'beforeinput') {
				row.ranges = e.getTargetRanges().map((r) => span(at(r.startContainer, r.startOffset), at(r.endContainer, r.endOffset)));
				if (!e.cancelable) row.uncancelable = true;
			}
			row.editor = editor();
			row.dom = lastDom = dom();
			const now = active();
			if (now !== focused) row.active = focused = now;
			// The source only where it moved since the last event, so the log shows each write once.
			const read = window.__test.getSource();
			if (read !== source) row.source = source = read;
			if (!e.isTrusted) row.untrusted = true;
			events.push(row);
			setTimeout(() => e.defaultPrevented && (row.prevented = true));
		}, { capture: true, signal: abort.signal });
	window.__inputLog = {
		abort,
		events,
		before: { source, editor: editor(), dom: dom(), active: focused },
		read: () => ({ source: window.__test.getSource(), editor: editor(), dom: dom(), active: active() })
	};
})()`;

// A row naming the phase a gesture reached, with the state at that moment.
export const markInputLog = (label) =>
	`window.__inputLog?.events.push({ t: 'mark', label: ${JSON.stringify(label)}, ...window.__inputLog.read() })`;

// Ends the log and returns it: the state when it started, every event, the state now.
export const STOP_INPUT_LOG = `(() => {
	const log = window.__inputLog;
	if (!log) return null;
	log.abort.abort();
	window.__inputLog = null;
	return { before: log.before, events: log.events, after: log.read() };
})()`;
