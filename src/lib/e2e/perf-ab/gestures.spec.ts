/**
 * The gestures `scripts/ci/perf-ab.mjs` times on several builds of the editor in one job. Each row
 * is one gesture on a loaded document, timed in the page from the key's keydown to the frame after
 * the tree first changes, and checked for the edit it made. `ROWS` names each row's key: the plain
 * key the gesture is ruled to cost the same as, so a slow gesture reads against it on one build.
 *
 * The probe runs from the tool's checkout against each build's production preview, so every build
 * is driven and timed by the same code; the page side it needs is real keys, the clipboard and the
 * harness's `window.__test` bridge. A row whose bridge call, plugin or edit a build lacks reports
 * "not on this ref" for that build instead of failing.
 *
 * The rows labelled "main-thread ms" read Chromium's main-thread counters around each key instead:
 * the in-page timer ends on a frame, so a key's cost under a frame reads the same on every build.
 *
 * Nothing reads the whole document between an undo and the next timed key: the editor serializes
 * once per content version, and a read there would hand the key a serialization already made.
 */

import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { EditorPage } from '../editor-page';
import { gotoReady } from '../goto-ready';
import { dragSelection } from '../selection-drag';
import { skipUnlessSupported } from '../browser-engine';
import { findInput, openFind, openReplace, replaceInput } from '../tests/search/helpers';
import { middleSpace, percentileMs, typingFixture } from '../tests/perf/latency-harness';
import {
	generateFixture,
	generateTriggerDense,
	type FixtureShape
} from '../../test/perf/fixtures/generate';

declare const process: { env: Record<string, string | undefined> };

/** A compared build: its name, its preview's URL, and the folder its rows' results go to. */
interface Build {
	name: string;
	url: string;
	results: string;
}

const BUILDS: Build[] = JSON.parse(process.env.PERF_AB_BUILDS ?? '[]');
const ROUND = Number(process.env.PERF_AB_ROUND ?? '1');
test.skip(BUILDS.length === 0, 'run through `node scripts/ci/perf-ab.mjs`');

/* ---- The rows ---- */

const ROWS = {
	'range-delete': { label: 'Delete over three paragraphs, middle to middle' },
	'range-backspace': { label: 'Backspace over the same range', key: ['range-delete'] },
	'range-letter': { label: 'a letter typed over the range', key: ['range-delete'] },
	'range-paste-line': { label: 'a paste of "one" over the range', key: ['range-delete'] },
	'range-paste-paragraphs': {
		label: 'a paste of "one\\n\\ntwo" over the range',
		key: ['range-delete']
	},
	'range-enter': { label: 'Enter over the range', key: ['range-delete'] },
	'range-shift-enter': { label: 'Shift+Enter over the range', key: ['range-delete'] },
	'whole-delete': { label: 'Delete over a divider held whole and the two paragraphs under it' },
	'whole-letter': { label: 'a letter typed over those blocks', key: ['whole-delete'] },
	'whole-enter': { label: 'Enter over those blocks', key: ['whole-delete'] },
	'whole-paste-line': { label: 'a paste of "one" over those blocks', key: ['whole-delete'] },
	'caret-letter': { label: 'a letter typed mid-paragraph (the control)' },
	'caret-enter': { label: 'Enter at a paragraph end' },
	'caret-paste-paragraphs': { label: 'a paste of "one\\n\\ntwo" mid-paragraph' },
	'caret-paste-text': { label: 'a paste of "one\\ntwo" at a paragraph end' },
	'drop-word': { label: 'a word dragged to its paragraph end', key: ['caret-paste-text'] },
	'drop-across': { label: 'a word dragged to the next paragraph start', key: ['range-paste-line'] },
	'range-drag': { label: 'a range across three paragraphs dragged two paragraphs down' },
	'range-extend': {
		label: 'main-thread ms: Shift+ArrowDown over a range across three paragraphs, painted'
	},
	'cut-paste-word': { label: 'the same word cut, then pasted at its paragraph end, by keys' },
	'finger-backspace-word': { label: "Backspace over a finger's word, mid-paragraph" },
	'finger-cut-line': { label: "a cut of a finger's word, a paragraph's last line" },
	'blocks-letter': { label: 'a letter typed at the end of the first block' },
	'blocks-letter-10mb': { label: 'a letter typed at the end of the first block, 10 MB' },
	'prose-letter': { label: 'a letter typed at the end of the first block, flat prose' },
	'list-letter': { label: 'a letter typed in the first item of a giant bullet list' },
	'table-gap-letter': {
		label: 'a letter typed in a paragraph over a 5,000-row table, a blank line between'
	},
	'table-flush-letter': {
		label: 'the same with the table flush under the paragraph',
		key: ['table-gap-letter']
	},
	'list-enter': { label: 'Enter at an item end, giant bullet list' },
	'list-enter-exit': { label: 'a second Enter, on the empty item the first opened' },
	'list-paste-ending': { label: 'a paste of "x\\n" at an item end', key: ['list-enter'] },
	'list-paste-two-endings': {
		label: 'a paste of "x\\n\\n" at an item end',
		key: ['list-enter', 'list-enter-exit']
	},
	'list-paste-text': { label: 'a paste of "one\\ntwo" at an item end', key: ['list-enter'] },
	'list-paste-blocks': {
		label: 'a paste of a paragraph, a heading and a paragraph at an item end'
	},
	'ordered-enter': { label: 'Enter at an item end, giant ordered list' },
	'ordered-paste-ending': { label: 'a paste of "x\\n" at an item end', key: ['ordered-enter'] },
	'ordered-loose-enter': {
		label: 'Enter at the first item end, 2,000 ordered items with a blank line between each'
	},
	'tab-item': {
		label: 'main-thread ms: Tab, then Shift+Tab, in a three-item list amid 1 MB of small blocks'
	},
	'tab-item-long-list': {
		label: 'main-thread ms: Tab, then Shift+Tab, in the seventh item of a 5,000-item list'
	},
	'tab-range-20': {
		label: 'main-thread ms: Tab over 20 selected items amid 1 MB of small blocks, to the last moved'
	},
	'fence-letter': { label: 'a letter typed at the end of a 60-line code fence, live mode' },
	'code-letter-500': {
		label: 'main-thread ms: a letter typed at the end of a 500-line code fence, live mode'
	},
	'code-letter-2000': {
		label: 'main-thread ms: a letter typed at the end of a 2,000-line code fence, live mode'
	},
	'code-letter-10000': {
		label: 'main-thread ms: a letter typed at the end of a 10,000-line code fence, live mode'
	},
	'code-letter-10000-start': {
		label: 'main-thread ms: a letter typed at line 1 of a 10,000-line code fence, live mode',
		key: ['code-letter-10000']
	},
	'code-colours-10000': {
		label:
			'main-thread ms of the exact colours landing as a burst of letters pauses, 10,000-line fence'
	},
	'fixed-fence-letter': {
		label: 'a letter typed at the end of a 500-line `%%%` block a plugin draws, live mode'
	},
	'footnote-letter': {
		label: 'a letter typed in prose dense with footnote references and [[wiki]] links'
	},
	'emoji-letter': { label: 'a letter typed at the end of a paragraph of fifty :shortcode: emoji' },
	'occurrence-letter': {
		label: 'a letter typed into a marked word in the middle of 2,000 paragraphs'
	},
	'toc-heading-letter': {
		label: 'a letter typed into a heading under a table of contents of 2,000 headings'
	},
	'quote-range-removal': { label: 'Backspace over a range across three lines of a giant quote' },
	'quote-paste-text': { label: 'a paste of "one" mid-line in a giant quote' },
	'quote-paste-blocks': { label: 'a paste of "a\\n\\nb" mid-line in a giant quote' },
	'quote-replace-all': { label: 'Replace All in a giant quote, every "alpha bravo" rewritten' },
	'search-query-1mb': {
		label: 'a letter typed into the find bar, 336 matches of 1 MB of small blocks'
	},
	'search-query-10mb': {
		label: 'a letter typed into the find bar, 89 matches of 10 MB of small blocks'
	},
	'search-open-letter-1mb': {
		label: 'a letter typed at the end of the first block, find bar open, 336 matches',
		key: ['blocks-letter']
	},
	'search-open-letter-10mb': {
		label: 'a letter typed at the end of the first block, find bar open, 89 matches of 10 MB',
		key: ['blocks-letter-10mb']
	},
	'search-backspace-10mb': {
		label: 'Backspace in the find bar, 8 matches to 89 of 10 MB of small blocks'
	},
	'search-first-letter-10mb': {
		label: 'a first letter typed into an empty find bar, 10 MB of small blocks'
	},
	'search-second-letter-10mb': {
		label: 'a second letter typed into the find bar, 10 MB of small blocks'
	},
	calibrate: { label: "main-thread ms: the probe's own script and layout, the runner's speed" },
	'plain-letter': { label: 'main-thread ms: a letter typed in a paragraph (the control)' },
	'box-letter': { label: 'main-thread ms: a letter typed in a :::note body' },
	'alert-letter': { label: 'main-thread ms: a letter typed in a > [!NOTE] body' },
	'details-letter': { label: 'main-thread ms: a letter typed in an open <details> body' },
	'notes-plain-letter': {
		label: 'main-thread ms: a letter typed in a paragraph, footnotes listed'
	},
	'notes-ref-letter': {
		label: 'main-thread ms: a letter typed in a paragraph citing a footnote, footnotes listed'
	},
	'move-paragraph': { label: 'main-thread ms: ArrowRight in a paragraph, occurrences marked' },
	'move-box': { label: 'main-thread ms: ArrowRight in a :::note body, occurrences marked' },
	'move-item': { label: 'main-thread ms: ArrowRight in a list item, occurrences marked' },
	'pause-letter-10mb': {
		label: 'main-thread ms: a letter typed after a pause, 10 MB of small blocks',
		key: ['pause-run-letter-10mb']
	},
	'pause-run-letter-10mb': {
		label: 'main-thread ms: a letter typed mid-run, 10 MB of small blocks (the control)'
	},
	'pause-letter-1mb': {
		label: 'main-thread ms: a letter typed after a pause, 1 MB of small blocks'
	},
	'pause-reload-letter-10mb': {
		label: 'main-thread ms: a letter typed after a pause past a reload, 10 MB of small blocks',
		key: ['pause-letter-10mb']
	},
	'mount-plain': { label: 'the first mount of 392k blocks citing footnotes, footnotes not listed' },
	'mount-footnotes': { label: 'the first mount of 392k blocks citing footnotes, footnotes listed' },
	'letter-flat-prose-1mb': {
		label: 'main-thread ms: a letter at the end of the first block, flat prose'
	},
	'letter-nested-containers-1mb': {
		label: 'main-thread ms: a letter in a paragraph over 1 MB of nested lists and quotes'
	},
	'letter-reference-heavy-1mb': {
		label:
			'main-thread ms: a letter at the end of the first block, 1 MB of links and their definitions'
	},
	'letter-table-heavy-1mb': {
		label: 'main-thread ms: a letter in a paragraph over 1 MB of small tables'
	},
	'letter-many-small-blocks-1mb': {
		label: 'main-thread ms: a letter at the end of the first block, 1 MB of small blocks'
	},
	'letter-giant-single-list-10mb': {
		label: 'main-thread ms: a letter in a paragraph over a 10 MB list'
	},
	'letter-giant-single-blockquote-10mb': {
		label: 'main-thread ms: a letter in a paragraph over a 10 MB quote'
	},
	'letter-giant-single-table-10mb': {
		label: 'main-thread ms: a letter in a paragraph over a 10 MB table'
	},
	'letter-flat-prose-10mb': {
		label: 'main-thread ms: a letter at the end of the first block, 10 MB of flat prose'
	},
	'letter-many-small-blocks-10mb': {
		label: 'main-thread ms: a letter at the end of the first block, 10 MB of small blocks'
	},
	'letter-reference-heavy-10mb': {
		label: 'main-thread ms: a letter at the end of the first block, 10 MB of links and definitions'
	},
	'letter-flat-prose-1mb-live': {
		label: 'main-thread ms: a letter at the end of the first block, flat prose, live mode',
		key: ['letter-flat-prose-1mb']
	},
	'letter-nested-containers-1mb-live': {
		label: 'main-thread ms: a letter over 1 MB of nested lists and quotes, live mode',
		key: ['letter-nested-containers-1mb']
	},
	'interior-giant-single-list-1mb': {
		label: 'main-thread ms: a letter at the end of the first item of a 1 MB list'
	},
	'interior-giant-single-blockquote-1mb': {
		label: 'main-thread ms: a letter at the end of the first paragraph of a 1 MB quote'
	},
	'interior-giant-single-table-1mb': {
		label: 'main-thread ms: a letter at the end of the first cell of a 1 MB table'
	},
	'interior-giant-single-list-10mb': {
		label: 'main-thread ms: a letter at the end of the first item of a 10 MB list'
	},
	'reading-many-small-blocks-1mb': {
		label: 'main-thread ms: a letter at the end of the first block, a listener reading its place',
		key: ['letter-many-small-blocks-1mb']
	},
	'reading-many-small-blocks-10mb': {
		label: 'main-thread ms: the same in 10 MB of small blocks',
		key: ['letter-many-small-blocks-10mb']
	},
	'reading-new-paragraph': {
		label:
			'main-thread ms: the first letter of a paragraph Enter opened, a listener reading its place'
	},
	'deep-quote-letter': {
		label: 'main-thread ms: a letter in a paragraph of a quote six deep, over 1 MB of small blocks'
	},
	'prose-split-10mb': {
		label: 'main-thread ms: Enter, then Backspace, at the end of the first block of 10 MB of prose'
	},
	'undo-letter': {
		label:
			'main-thread ms: Ctrl+Z on a letter typed at the end of the first block, 1 MB of small blocks'
	},
	'peer-write': {
		label: "main-thread ms: a peer's letter written mid-document, 1 MB of small blocks"
	},
	'peer-write-list': {
		label: "main-thread ms: a peer's letter written in an item mid-way down a 1 MB list"
	},
	'peer-letter': {
		label: "main-thread ms: a letter at the end of the first block right after a peer's letter",
		key: ['letter-many-small-blocks-1mb']
	},
	'peer-undo': {
		label: 'main-thread ms: Ctrl+Z on that letter after 50 peer letters mid-document',
		key: ['undo-letter']
	},
	'copy-first-many-small-blocks-1mb': {
		label: 'main-thread ms: Ctrl+C over two paragraphs right after a write, 1 MB of small blocks'
	},
	'copy-first-giant-single-blockquote-1mb': {
		label: 'main-thread ms: Ctrl+C over two paragraphs of a 1 MB quote right after a write'
	},
	'copy-first-giant-single-list-1mb': {
		label: 'main-thread ms: Ctrl+C over two items of a 1 MB list right after a write'
	},
	'copy-first-giant-single-list-10mb': {
		label: 'main-thread ms: Ctrl+C over two items of a 10 MB list right after a write'
	},
	'shift-tab-loose-item': {
		label: 'main-thread ms: Shift+Tab on a nested item under a blank line, 5,000-item list'
	}
} as const;

type RowId = keyof typeof ROWS;

// What the release gate (`perf-ab.mjs --gate`) leaves out, to stay near 40 minutes on a runner:
// variants of a row it keeps, and frame-timed rows a main-thread row reads better. A table runs all.
const OUT_OF_GATE: ReadonlySet<RowId> = new Set<RowId>([
	'range-backspace',
	'range-paste-paragraphs',
	'range-shift-enter',
	'range-enter',
	'drop-word',
	'finger-backspace-word',
	'tab-range-20',
	'code-letter-10000',
	'mount-plain',
	'whole-delete',
	'whole-letter',
	'whole-enter',
	'whole-paste-line',
	'drop-across',
	'range-drag',
	'finger-cut-line',
	'blocks-letter',
	'blocks-letter-10mb',
	'prose-letter',
	'list-letter',
	'table-flush-letter',
	'code-letter-2000',
	'code-letter-10000-start',
	'code-colours-10000',
	'list-paste-two-endings',
	'ordered-paste-ending',
	'search-open-letter-1mb',
	'search-open-letter-10mb',
	'search-backspace-10mb',
	'search-first-letter-10mb',
	'search-second-letter-10mb',
	'notes-plain-letter',
	'move-box',
	'move-item',
	'pause-letter-10mb',
	'pause-run-letter-10mb',
	'pause-reload-letter-10mb',
	'mount-footnotes'
]);

test.beforeEach(() => {
	const gated = process.env.PERF_AB_GATE === '1';
	test.skip(gated && OUT_OF_GATE.has(test.info().title as RowId), 'left out of the release gate');
});

interface Row {
	label: string;
	/** The rows whose summed time this row is ruled to equal. */
	key?: readonly RowId[];
}

// Typed apart from the table, which a type naming its own keys can't annotate, so a key naming no
// row fails the type check here.
const rows: Record<RowId, Row> = ROWS;

/* ---- Each build in turn ---- */

// The build the running half of a row times, which every result below is written for.
let timing: Build = BUILDS[0];

/** Thrown by `absent`: ends one build's half of a row, not the row. */
class NotOnThisRef extends Error {}

/** Opens a fresh page on the build a half of a row times, with the test's own context options. */
type Open = () => Promise<BrowserContext>;

/** Row `id`, run on each build back to back on a fresh context, so a pair sits seconds apart; the
 *  build that goes first turns with the row and the round. */
function row(id: RowId, body: (page: Page, open: Open) => Promise<void>): void {
	test(id, async ({ browser, viewport, hasTouch, permissions }) => {
		const turn = (Object.keys(rows).indexOf(id) + ROUND) % BUILDS.length;
		let failed: unknown;
		let ran = false;
		for (const build of [...BUILDS.slice(turn), ...BUILDS.slice(0, turn)]) {
			timing = build;
			const open: Open = () =>
				browser.newContext({ baseURL: build.url, viewport, hasTouch, permissions });
			const context = await open();
			try {
				await body(await context.newPage(), open);
				ran = true;
			} catch (error) {
				if (!(error instanceof NotOnThisRef)) {
					failed ??= error;
					write(id, { error: `${error}` });
				}
			} finally {
				await context.close();
			}
		}
		if (failed !== undefined) throw failed;
		test.skip(!ran, 'not on any ref');
	});
}

/* ---- Results ---- */

function write(id: RowId, result: object): void {
	mkdirSync(timing.results, { recursive: true });
	const order = Object.keys(rows).indexOf(id);
	const row = rows[id];
	const line = JSON.stringify({ id, order, label: row.label, key: row.key ?? [], ...result });
	writeFileSync(path.join(timing.results, `${id}.json`), line + '\n');
}

/** `change` is what the last sample's edit did to the watched blocks, so a reader sees whether
 *  every build made the same edit. */
function report(id: RowId, samples: number[], change: Change): void {
	const p50Ms = percentileMs(samples, 50);
	write(id, { samples, p50Ms, p95Ms: percentileMs(samples, 95), change });
}

/** A row read on the main thread: `samples` are each key's main-thread ms, `frames` the in-page
 *  timer's, and `parts` the medians of the script, style and layout shares. */
function reportWork(id: RowId, work: Work[], frames: number[], change: Change): void {
	const task = work.map((w) => w.taskMs);
	const median = (part: keyof Work) =>
		percentileMs(
			work.map((w) => w[part]),
			50
		);
	write(id, {
		samples: task,
		p50Ms: percentileMs(task, 50),
		p95Ms: percentileMs(task, 95),
		change,
		frames: { samples: frames, p50Ms: percentileMs(frames, 50), p95Ms: percentileMs(frames, 95) },
		parts: {
			scriptMs: median('scriptMs'),
			styleMs: median('styleMs'),
			layoutMs: median('layoutMs'),
			layoutsMax: Math.max(0, ...work.map((w) => w.layouts))
		},
		work
	});
}

/** Records the row as one this build cannot run, and ends this build's half of it. */
function absent(id: RowId, reason: string): never {
	write(id, { absent: reason });
	throw new NotOnThisRef(reason);
}

/* ---- The page side ---- */

/** What a row watches: the top-level block count, and the raw length of `span` siblings from `path`;
 *  with `content`, their bytes too, for an edit that moves bytes and keeps the length. */
interface Watch {
	path: number[];
	span?: number;
	content?: true;
}

interface Snapshot {
	blocks: number;
	bytes: number;
	text?: string;
}

type Change = Omit<Snapshot, 'text'>;

type Timed = { ms: number; change: Change } | { unheard: true } | { unchanged: true };

/** Installs `window.__ab`: the watched snapshot, and a timer armed on one key. Runs in the page. */
function installInPage(): void {
	const w = window as any;
	const snapshot = ({ path, span = 1, content }: Watch): Snapshot => {
		const doc = w.__test.getDocument();
		let parent = doc;
		for (const i of path.slice(0, -1)) parent = parent.children[i];
		const first = path[path.length - 1];
		let bytes = 0;
		let text = '';
		for (let i = first; i < first + span; i++) {
			bytes += parent.children[i]?.raw.length ?? 0;
			if (content) text += parent.children[i]?.raw ?? '';
		}
		return content
			? { blocks: doc.children.length, bytes, text }
			: { blocks: doc.children.length, bytes };
	};
	const same = (a: Snapshot, b: Snapshot) =>
		a.blocks === b.blocks && a.bytes === b.bytes && a.text === b.text;
	// A key's timer starts at its keydown; a drop's, named `drop`, at the drop event. With `until`,
	// it ends once the watched blocks read `until`, for a gesture that may land in several writes.
	const arm = (key: string, watch: Watch, base: Snapshot, deadline: number, until?: Snapshot) => {
		const type = key === 'drop' ? 'drop' : 'keydown';
		w.__ab.timed = new Promise<Timed>((done) => {
			// A deadline, not an order: a key that never reaches the page ends the row.
			const unheard = setTimeout(() => done({ unheard: true }), deadline);
			const onKey = (e: Event) => {
				// A chord's modifier goes down first, and the edit belongs to the key after it.
				if (type === 'keydown' && (e as KeyboardEvent).key.toLowerCase() !== key) return;
				clearTimeout(unheard);
				window.removeEventListener(type, onKey, true);
				const start = performance.now();
				const poll = () =>
					requestAnimationFrame(() => {
						const now = snapshot(watch);
						if (until ? same(now, until) : !same(now, base)) {
							requestAnimationFrame(() => {
								const end = snapshot(watch);
								const change = { blocks: end.blocks - base.blocks, bytes: end.bytes - base.bytes };
								done({ ms: performance.now() - start, change });
							});
						} else if (performance.now() - start > deadline) done({ unchanged: true });
						else poll();
					});
				poll();
			};
			window.addEventListener(type, onKey, true);
		});
	};
	// A caret move changes no bytes: its timer ends on the frame after the selection's focus moves.
	const armMove = (key: string, deadline: number) => {
		const focus = () => JSON.stringify(w.__test.getSelection()?.focus ?? null);
		const base = focus();
		w.__ab.timed = new Promise<Timed>((done) => {
			const unheard = setTimeout(() => done({ unheard: true }), deadline);
			const onKey = (e: KeyboardEvent) => {
				if (e.key.toLowerCase() !== key) return;
				clearTimeout(unheard);
				window.removeEventListener('keydown', onKey, true);
				const start = performance.now();
				const poll = () =>
					requestAnimationFrame(() => {
						if (focus() !== base) {
							const change = { blocks: 0, bytes: 0 };
							requestAnimationFrame(() => done({ ms: performance.now() - start, change }));
						} else if (performance.now() - start > deadline) done({ unchanged: true });
						else poll();
					});
				poll();
			};
			window.addEventListener('keydown', onKey, true);
		});
	};
	// A find bar's timer ends on the frame after its tally reads `tally`.
	const armSettled = (key: string, tally: string, deadline: number) => {
		const text = () =>
			document.querySelector('.search-count')?.textContent?.trim().replace(/\s+/g, ' ');
		w.__ab.timed = new Promise<Timed>((done) => {
			const unheard = setTimeout(() => done({ unheard: true }), deadline);
			const onKey = (e: KeyboardEvent) => {
				if (e.key.toLowerCase() !== key) return;
				clearTimeout(unheard);
				window.removeEventListener('keydown', onKey, true);
				const start = performance.now();
				const poll = () =>
					requestAnimationFrame(() => {
						if (text() === tally) {
							const change = { blocks: 0, bytes: 0 };
							requestAnimationFrame(() => done({ ms: performance.now() - start, change }));
						} else if (performance.now() - start > deadline) done({ unchanged: true });
						else poll();
					});
				poll();
			};
			window.addEventListener('keydown', onKey, true);
		});
	};
	w.__ab = { snapshot, same, arm, armMove, armSettled };
}

const snapshot = (page: Page, watch: Watch): Promise<Snapshot> =>
	page.evaluate((watch) => (window as any).__ab.snapshot(watch), watch);

/** The bridge calls a row makes, each checked before the row starts. */
const BRIDGE = [
	'setSource',
	'getSource',
	'getDocument',
	'placeCaret',
	'setSelection',
	'getSelection',
	'isBlockMounted',
	'rects.scrollTo'
];

/** Opens the row's route, checks the build has every bridge call in `needs`, and loads `source`,
 *  keeping its trimmed bytes in the page as what each edit and the last undo are checked against. */
async function load(
	page: Page,
	id: RowId,
	source: string,
	open: (editor: EditorPage) => Promise<void> = (editor) => editor.goto(),
	needs: readonly string[] = BRIDGE
): Promise<EditorPage> {
	const editor = new EditorPage(page);
	await open(editor);
	const missing = await page.evaluate((needs) => {
		const t = (window as any).__test;
		return needs.filter(
			(name) => typeof name.split('.').reduce((at: any, key) => at?.[key], t) !== 'function'
		);
	}, needs);
	if (missing.length > 0) absent(id, `the bridge has no ${missing.join(', ')}`);
	await page.evaluate(installInPage);
	const trimmed = source.replace(/\s+$/, '');
	await page.evaluate(
		({ source, trimmed }) => {
			(window as any).__abBefore = trimmed;
			return (window as any).__test.setSource(source);
		},
		{ source, trimmed }
	);
	await page.waitForFunction(
		(length) => {
			const doc = (window as any).__test.getDocument();
			let at = doc.prefix.length + doc.suffix.length;
			for (const child of doc.children) at += child.leadingTrivia.length + child.raw.length;
			return at >= length;
		},
		trimmed.length,
		{ timeout: LOAD_TIMEOUT_MS, polling: 16 }
	);
	await editor.waitForRenderFlush();
	return editor;
}

/** Times `press` from the keydown of `key` to the frame after `watch` first changes, or reads
 *  `until`, and with a `meter`, the main-thread time from just before the key to that frame. */
async function timedKey(
	page: Page,
	key: string,
	watch: Watch,
	press: () => Promise<void>,
	deadline: number,
	meter?: Meter,
	until?: Snapshot
): Promise<Timed & { work?: Work }> {
	const base = await snapshot(page, watch);
	await page.evaluate(
		({ key, watch, base, deadline, until }) =>
			(window as any).__ab.arm(key, watch, base, deadline, until),
		{ key, watch, base, deadline, until }
	);
	return measured(page, press, meter);
}

/** `timedKey` for a caret move: to the frame after the selection's focus moves. */
async function timedMove(
	page: Page,
	key: string,
	press: () => Promise<void>,
	deadline: number,
	meter: Meter
): Promise<Timed & { work?: Work }> {
	await page.evaluate(({ key, deadline }) => (window as any).__ab.armMove(key, deadline), {
		key,
		deadline
	});
	return measured(page, press, meter);
}

/** `timedKey` for a find bar's letter: to the frame after the tally reads `tally`. */
async function timedSettled(
	page: Page,
	key: string,
	tally: string,
	press: () => Promise<void>,
	deadline: number
): Promise<Timed & { work?: Work }> {
	await page.evaluate(
		({ key, tally, deadline }) => (window as any).__ab.armSettled(key, tally, deadline),
		{ key, tally, deadline }
	);
	return measured(page, press);
}

/** Presses the armed key and waits for its timer, reading `meter` either side when given. */
async function measured(
	page: Page,
	press: () => Promise<void>,
	meter?: Meter
): Promise<Timed & { work?: Work }> {
	const before = meter && (await meter());
	await press();
	const timed = await page.evaluate(() => (window as any).__ab.timed as Promise<Timed>);
	if (!before || !('ms' in timed)) return timed;
	return { ...timed, work: workBetween(before, await meter!()) };
}

/** Undoes until `watch` reads `loaded` again; a paste may take two steps on some builds. */
async function undoTo(editor: EditorPage, watch: Watch, loaded: Snapshot): Promise<void> {
	for (let step = 0; step < 3; step++) {
		await editor.undo();
		await editor.waitForRenderFlush();
		const now = await snapshot(editor.page, watch);
		if (now.blocks === loaded.blocks && now.bytes === loaded.bytes && now.text === loaded.text)
			return;
	}
	throw new Error('three undos did not put the watched blocks back');
}

/** Throws unless the source is the loaded one, naming the first byte that differs. */
async function expectRestored(page: Page): Promise<void> {
	const diff = await page.evaluate(() => {
		const w = window as any;
		const actual: string = w.__test.getSource().replace(/\s+$/, '');
		const wanted: string = w.__abBefore;
		if (actual === wanted) return null;
		let at = 0;
		while (at < actual.length && actual[at] === wanted[at]) at++;
		const near = (s: string) => JSON.stringify(s.slice(Math.max(0, at - 20), at + 20));
		return `${near(actual)} at byte ${at}, wanted ${near(wanted)}`;
	});
	if (diff !== null) throw new Error(`the undos left ${diff}`);
}

/* ---- Main-thread time ---- */

/** The page's main-thread time over a span, in ms: all of it, and its script, style and layout. */
interface Work {
	taskMs: number;
	scriptMs: number;
	styleMs: number;
	layoutMs: number;
	/** The layouts and style recalculations run over the span, counted rather than timed. */
	layouts: number;
	styles: number;
}

type Meter = () => Promise<Work>;

const COUNTERS: Record<'taskMs' | 'scriptMs' | 'styleMs' | 'layoutMs', string> = {
	taskMs: 'TaskDuration',
	scriptMs: 'ScriptDuration',
	styleMs: 'RecalcStyleDuration',
	layoutMs: 'LayoutDuration'
};
const COUNTS: Record<'layouts' | 'styles', string> = {
	layouts: 'LayoutCount',
	styles: 'RecalcStyleCount'
};

/** Reads Chromium's running main-thread totals for `page`; a span costs the difference. */
async function workMeter(page: Page): Promise<Meter> {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Performance.enable');
	return async () => {
		const { metrics } = await cdp.send('Performance.getMetrics');
		const value = (name: string) => metrics.find((m) => m.name === name)?.value ?? 0;
		const times = Object.entries(COUNTERS).map(([part, name]) => [part, value(name) * 1000]);
		const counts = Object.entries(COUNTS).map(([part, name]) => [part, value(name)]);
		return Object.fromEntries([...times, ...counts]) as Work;
	};
}

const workBetween = (from: Work, to: Work): Work => ({
	taskMs: to.taskMs - from.taskMs,
	scriptMs: to.scriptMs - from.scriptMs,
	styleMs: to.styleMs - from.styleMs,
	layoutMs: to.layoutMs - from.layoutMs,
	layouts: to.layouts - from.layouts,
	styles: to.styles - from.styles
});

/* ---- Sampling ---- */

const LOAD_TIMEOUT_MS = 480_000;
// The first sample is unmeasured, and a build where the key does nothing fails it fast.
const FIRST_DEADLINE_MS = 15_000;
const DEADLINE_MS = 60_000;

interface EditRow {
	/** Puts the caret or the range where every sample starts; an edit it makes is undone too. */
	place: () => Promise<void>;
	key: string;
	press: () => Promise<void>;
	watch: Watch;
	/** What is wrong with the edit, or null. */
	check?: () => Promise<string | null>;
	samples: number;
	/** Reads each sample on the main thread too. */
	meter?: Meter;
}

/** One unmeasured sample, then `samples` timed ones, each undone before the next. */
async function editRow(editor: EditorPage, id: RowId, row: EditRow): Promise<void> {
	const page = editor.page;
	const samples: number[] = [];
	const work: Work[] = [];
	let change: Change = { blocks: 0, bytes: 0 };
	for (let i = -1; i < row.samples; i++) {
		const loaded = await snapshot(page, row.watch);
		await row.place();
		await editor.waitForRenderFlush();
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const timed = await timedKey(page, row.key, row.watch, row.press, deadline, row.meter);
		if ('unheard' in timed) throw new Error(`no ${row.key} keydown reached the page`);
		if ('unchanged' in timed) {
			if (i < 0) absent(id, `${row.key} changed nothing`);
			throw new Error(`${row.key} left the watched blocks as they were`);
		}
		const wrong = (await row.check?.()) ?? null;
		if (wrong !== null) {
			if (i < 0) absent(id, `the edit left ${wrong}`);
			throw new Error(`the edit left ${wrong}`);
		}
		if (i >= 0) samples.push(timed.ms);
		if (i >= 0 && timed.work) work.push(timed.work);
		change = timed.change;
		await undoTo(editor, row.watch, loaded);
	}
	await expectRestored(page);
	if (row.meter) reportWork(id, work, samples, change);
	else report(id, samples, change);
}

/** `keys` letters typed after one unmeasured letter, each after `before` and timed to the watched
 *  block growing (on the main thread too, given a `meter`); `check` says what's wrong with the source. */
async function letterRow(
	editor: EditorPage,
	id: RowId,
	watch: Watch,
	keys: number,
	meter?: Meter,
	before?: () => Promise<void>,
	check: () => Promise<string | null> = () => insertedOnly(editor.page, 'x'.repeat(keys + 1))
): Promise<void> {
	const page = editor.page;
	const samples: number[] = [];
	const work: Work[] = [];
	let change: Change = { blocks: 0, bytes: 0 };
	for (let i = -1; i < keys; i++) {
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const press = () => page.keyboard.press('x');
		await before?.();
		const timed = await timedKey(page, 'x', watch, press, deadline, meter);
		if ('unheard' in timed) throw new Error('no x keydown reached the page');
		if ('unchanged' in timed) {
			if (i < 0) absent(id, 'a typed letter changed nothing');
			throw new Error('a typed letter left the watched block as it was');
		}
		if (i >= 0) samples.push(timed.ms);
		if (i >= 0 && timed.work) work.push(timed.work);
		change = timed.change;
	}
	const wrong = await check();
	if (wrong !== null) throw new Error(`the letters left ${wrong}`);
	if (meter) reportWork(id, work, samples, change);
	else report(id, samples, change);
}

/** What is wrong with the source if it isn't the loaded one with `text` inserted in one place. */
function insertedOnly(page: Page, text: string): Promise<string | null> {
	return page.evaluate((text) => {
		const w = window as any;
		const before: string = w.__abBefore;
		const after: string = w.__test.getSource().replace(/\s+$/, '');
		let head = 0;
		while (head < before.length && before[head] === after[head]) head++;
		let tail = 0;
		while (
			tail < before.length - head &&
			before[before.length - 1 - tail] === after[after.length - 1 - tail]
		)
			tail++;
		const removed = before.slice(head, before.length - tail);
		const inserted = after.slice(head, after.length - tail);
		if (removed === '' && inserted === text) return null;
		return `${JSON.stringify(inserted.slice(0, 40))} for ${JSON.stringify(removed.slice(0, 40))} at byte ${head}`;
	}, text);
}

/* ---- A document of many small paragraphs ---- */

const FIXTURE_BYTES = 1_000_000;
const RANGE_SAMPLES = 20;
const LEAF_SAMPLES = 12;
const TYPED_KEYS = 40;

const smallBlocks = () => generateFixture('many-small-blocks', FIXTURE_BYTES);

/** The small-blocks document with its middle block a divider, so a range from it to the end of the
 *  paragraph two below holds every block it touches whole. */
function dividedBlocks(): string {
	const blocks = smallBlocks().split('\n\n');
	// What follows the last blank line is empty, and no block.
	blocks[Math.floor((blocks.length - 1) / 2)] = '***';
	return blocks.join('\n\n');
}

const PARAGRAPHS = ['paragraph', 'paragraph', 'paragraph'];

/** Loads `source` and returns the middle top-level index, the first of three blocks of `kinds`
 *  every range and caret row there lands in. */
async function loadMiddle(
	page: Page,
	id: RowId,
	source = smallBlocks(),
	kinds: readonly string[] = PARAGRAPHS,
	needs: readonly string[] = BRIDGE
): Promise<{ editor: EditorPage; middle: number }> {
	const editor = await load(page, id, source, undefined, needs);
	const { middle, found } = await page.evaluate(() => {
		const children = (window as any).__test.getDocument().children;
		const middle = Math.floor(children.length / 2);
		return { middle, found: [0, 1, 2].map((k) => children[middle + k].kind as string) };
	});
	if (found.join() !== kinds.join())
		throw new Error(
			`blocks ${middle}..${middle + 2} are ${found.join(', ')}, not ${kinds.join(', ')}`
		);
	return { editor, middle };
}

/** Scrolls block `first` into the window and returns the text length of each block up to `last`:
 *  its raw bytes less the line ending they end with. */
async function bringIntoView(page: Page, first: number, last: number): Promise<number[]> {
	await page.evaluate(
		(path) => (window as any).__test.rects.scrollTo(path, { block: 'center' }),
		[first]
	);
	await new EditorPage(page).waitForRenderFlush();
	return page.evaluate(
		({ first, last }) => {
			const t = (window as any).__test;
			const lengths: number[] = [];
			for (let i = first; i <= last; i++) {
				if (!t.isBlockMounted([i])) throw new Error(`block ${i} is not mounted`);
				lengths.push(t.getDocument().children[i].raw.replace(/\r?\n$/, '').length);
			}
			return lengths;
		},
		{ first, last }
	);
}

/** The document byte at `offset` into top-level block `block`. */
function byteAt(page: Page, block: number, offset: number): Promise<number> {
	return page.evaluate(
		({ block, offset }) => {
			const doc = (window as any).__test.getDocument();
			let at = doc.prefix.length;
			for (let i = 0; i < block; i++)
				at += doc.children[i].leadingTrivia.length + doc.children[i].raw.length;
			return at + doc.children[block].leadingTrivia.length + offset;
		},
		{ block, offset }
	);
}

/** What is wrong with the source if it doesn't keep the loaded bytes around `remove` bytes from
 *  `at`, with bytes there whose non-whitespace is one of `inks`. */
function splicedAt(
	page: Page,
	at: number,
	remove: number,
	inks: readonly string[]
): Promise<string | null> {
	return page.evaluate(
		({ at, remove, inks }) => {
			const w = window as any;
			const before: string = w.__abBefore;
			const after: string = w.__test.getSource().replace(/\s+$/, '');
			const tail = before.length - at - remove;
			const kept =
				after.length >= at + tail &&
				after.slice(0, at) === before.slice(0, at) &&
				after.slice(after.length - tail) === before.slice(before.length - tail);
			const ink = after.slice(at, after.length - tail).replace(/\s+/g, '');
			if (kept && inks.includes(ink)) return null;
			return `${JSON.stringify(after.slice(Math.max(0, at - 20), at + 40))} around byte ${at}`;
		},
		{ at, remove, inks }
	);
}

/** Selects `from` in block `first` to `to` two blocks below, the caret at `caret` first; what it
 *  reads back as where that isn't the range asked, since `setSelection` answers only a boolean. */
async function misselected(
	page: Page,
	first: number,
	from: number,
	to: number,
	caret: [block: number, offset: number]
): Promise<string | null> {
	const last = first + 2;
	await bringIntoView(page, first, last);
	await new EditorPage(page).focusBlockAtPath([caret[0]], caret[1]);
	const got = await page.evaluate(
		async ({ first, last, from, to }) => {
			const t = (window as any).__test;
			const range = {
				anchor: { path: [first], offset: from },
				focus: { path: [last], offset: to }
			};
			if (!(await t.setSelection(range))) return 'declined';
			const sel = t.getSelection();
			const at = (p: { path: number[]; offset: number } | undefined) =>
				p ? `${p.path.join('.')}@${p.offset}` : 'none';
			return `${at(sel?.anchor)} to ${at(sel?.focus)}`;
		},
		{ first, last, from, to }
	);
	const wanted = `${first}@${from} to ${last}@${to}`;
	return got === wanted ? null : `the selection is ${got}, wanted ${wanted}`;
}

interface RangeGesture {
	key: string;
	press: (editor: EditorPage) => Promise<void>;
	/** The non-whitespace the edit may put where the range was. */
	inks: readonly string[];
	clip?: string;
}

/** Where a range row's range runs, how it is drawn, and the bytes its edit may change (`changes`,
 *  from `at`, whitespace aside). */
interface Span {
	source: () => string;
	kinds: readonly string[];
	ends: (first: number, third: number) => [from: number, to: number];
	select: (page: Page, id: RowId, first: number, from: number, to: number) => Promise<void>;
	changes: (
		page: Page,
		first: number,
		from: number,
		to: number
	) => Promise<[at: number, remove: number]>;
}

/** The middle of one paragraph to the middle of the paragraph two below. */
const MIDDLES: Span = {
	source: smallBlocks,
	kinds: PARAGRAPHS,
	ends: (first, third) => [Math.floor(first / 2), Math.floor(third / 2)],
	async select(page, _id, first, from, to) {
		const wrong = await misselected(page, first, from, to, [first, from]);
		if (wrong !== null) throw new Error(wrong);
	},
	async changes(page, first, from, to) {
		const at = await byteAt(page, first, from);
		return [at, (await byteAt(page, first + 2, to)) - at];
	}
};

/** A divider held whole to the end of the paragraph two below: no text kept at either end. A build
 *  that reads the range back otherwise can't run the row. */
const WHOLE: Span = {
	source: dividedBlocks,
	kinds: ['thematicBreak', 'paragraph', 'paragraph'],
	ends: (_first, third) => [0, third],
	async select(page, id, first, from, to) {
		const wrong = await misselected(page, first, from, to, [first + 2, to]);
		if (wrong !== null) absent(id, wrong);
	},
	// A block taken whole takes a blank line beside it, so the blank lines around the range count.
	async changes(page, first) {
		const above = await page.evaluate(
			(block) => (window as any).__test.getDocument().children[block].raw.replace(/\r?\n$/, ''),
			first - 1
		);
		const at = await byteAt(page, first - 1, above.length);
		return [at, (await byteAt(page, first + 3, 0)) - at];
	}
};

async function rangeRow(
	page: Page,
	id: RowId,
	gesture: RangeGesture,
	span: Span = MIDDLES
): Promise<void> {
	const { editor, middle } = await loadMiddle(page, id, span.source(), span.kinds);
	const [firstLength, , thirdLength] = await bringIntoView(page, middle, middle + 2);
	const [from, to] = span.ends(firstLength, thirdLength);
	const [at, remove] = await span.changes(page, middle, from, to);
	if (gesture.clip !== undefined) await editor.seedClipboard(gesture.clip);
	await editRow(editor, id, {
		place: () => span.select(page, id, middle, from, to),
		key: gesture.key,
		press: () => gesture.press(editor),
		watch: { path: [middle], span: 3 },
		check: () => splicedAt(page, at, remove, gesture.inks),
		samples: RANGE_SAMPLES
	});
}

const pressing = (chord: string) => (editor: EditorPage) => editor.page.keyboard.press(chord);
const pasting = (editor: EditorPage) => editor.paste();

test.describe('perf a/b: over a range across three paragraphs, 1 MB of small blocks', () => {
	row('range-delete', async (page) => {
		await rangeRow(page, 'range-delete', { key: 'delete', press: pressing('Delete'), inks: [''] });
	});

	row('range-backspace', async (page) => {
		await rangeRow(page, 'range-backspace', {
			key: 'backspace',
			press: pressing('Backspace'),
			inks: ['']
		});
	});

	row('range-letter', async (page) => {
		await rangeRow(page, 'range-letter', { key: 'x', press: pressing('x'), inks: ['x'] });
	});

	row('range-paste-line', async (page) => {
		await rangeRow(page, 'range-paste-line', {
			key: 'v',
			press: pasting,
			inks: ['one'],
			clip: 'one'
		});
	});

	row('range-paste-paragraphs', async (page) => {
		await rangeRow(page, 'range-paste-paragraphs', {
			key: 'v',
			press: pasting,
			inks: ['onetwo'],
			clip: 'one\n\ntwo'
		});
	});

	row('range-enter', async (page) => {
		await rangeRow(page, 'range-enter', { key: 'enter', press: pressing('Enter'), inks: [''] });
	});

	row('range-shift-enter', async (page) => {
		// A hard line break is written as a backslash or as trailing spaces, whichever the build uses.
		await rangeRow(page, 'range-shift-enter', {
			key: 'enter',
			press: pressing('Shift+Enter'),
			inks: ['', '\\']
		});
	});
});

test.describe('perf a/b: over a divider held whole and two paragraphs, 1 MB of small blocks', () => {
	row('whole-delete', async (page) => {
		const gesture = { key: 'delete', press: pressing('Delete'), inks: [''] };
		await rangeRow(page, 'whole-delete', gesture, WHOLE);
	});

	row('whole-letter', async (page) => {
		await rangeRow(page, 'whole-letter', { key: 'x', press: pressing('x'), inks: ['x'] }, WHOLE);
	});

	row('whole-enter', async (page) => {
		const gesture = { key: 'enter', press: pressing('Enter'), inks: [''] };
		await rangeRow(page, 'whole-enter', gesture, WHOLE);
	});

	row('whole-paste-line', async (page) => {
		const gesture = { key: 'v', press: pasting, inks: ['one'], clip: 'one' };
		await rangeRow(page, 'whole-paste-line', gesture, WHOLE);
	});
});

test.describe('perf a/b: at a caret, 1 MB of small blocks', () => {
	row('caret-letter', async (page) => {
		const { editor, middle } = await loadMiddle(page, 'caret-letter');
		const [length] = await bringIntoView(page, middle, middle);
		await editor.focusBlockAtPath([middle], Math.floor(length / 2));
		await letterRow(editor, 'caret-letter', { path: [middle] }, TYPED_KEYS);
	});

	row('caret-enter', async (page) => {
		const { editor, middle } = await loadMiddle(page, 'caret-enter');
		const [length] = await bringIntoView(page, middle, middle);
		const at = await byteAt(page, middle, length);
		await editRow(editor, 'caret-enter', {
			place: async () => {
				await bringIntoView(page, middle, middle);
				await editor.focusBlockAtPath([middle], length);
			},
			key: 'enter',
			press: () => page.keyboard.press('Enter'),
			watch: { path: [middle] },
			check: () => splicedAt(page, at, 0, ['']),
			samples: RANGE_SAMPLES
		});
	});

	row('caret-paste-paragraphs', async (page) => {
		const { editor, middle } = await loadMiddle(page, 'caret-paste-paragraphs');
		const [length] = await bringIntoView(page, middle, middle);
		const offset = Math.floor(length / 2);
		const at = await byteAt(page, middle, offset);
		await editor.seedClipboard('one\n\ntwo');
		await editRow(editor, 'caret-paste-paragraphs', {
			place: async () => {
				await bringIntoView(page, middle, middle);
				await editor.focusBlockAtPath([middle], offset);
			},
			key: 'v',
			press: () => editor.paste(),
			watch: { path: [middle] },
			check: () => splicedAt(page, at, 0, ['onetwo']),
			samples: RANGE_SAMPLES
		});
	});

	row('caret-paste-text', async (page) => {
		const { editor, middle } = await loadMiddle(page, 'caret-paste-text');
		const [length] = await bringIntoView(page, middle, middle);
		const at = await byteAt(page, middle, length);
		await editor.seedClipboard('one\ntwo');
		await editRow(editor, 'caret-paste-text', {
			place: async () => {
				await bringIntoView(page, middle, middle);
				await editor.focusBlockAtPath([middle], length);
			},
			key: 'v',
			press: () => editor.paste(),
			watch: { path: [middle] },
			check: () => splicedAt(page, at, 0, ['onetwo']),
			samples: LEAF_SAMPLES
		});
	});
});

/* ---- A dragged word ---- */

/** The text of top-level blocks `first` to `last`, each block's raw less its line ending. */
function textsOf(page: Page, first: number, last: number): Promise<string[]> {
	return page.evaluate(
		({ first, last }) => {
			const children = (window as any).__test.getDocument().children;
			const texts: string[] = [];
			for (let i = first; i <= last; i++) texts.push(children[i].raw.replace(/\r?\n$/, ''));
			return texts;
		},
		{ first, last }
	);
}

/** What is wrong with blocks `first` on, if their texts aren't `wanted`. */
async function textsWrong(page: Page, first: number, wanted: string[]): Promise<string | null> {
	const got = await textsOf(page, first, first + wanted.length - 1);
	return got.join('\n') === wanted.join('\n')
		? null
		: `${JSON.stringify(got)}, wanted ${JSON.stringify(wanted)}`;
}

/** The viewport point on raw offset `offset` of top-level block `block`, `right` pixels on. */
async function pointOn(page: Page, block: number, offset: number, right = 0) {
	const at = await page.evaluate(
		({ block, offset }) => (window as any).__test.pointAtRaw([block], offset, 'after'),
		{ block, offset }
	);
	if (!at) throw new Error(`no point at ${offset} of block ${block}`);
	return { x: at.x + right, y: at.y };
}

/** The middle paragraph's second word selected, the browser's own range inside the block. */
async function selectWord(
	editor: EditorPage,
	middle: number,
	word: [number, number],
	last: number
) {
	await bringIntoView(editor.page, middle, last);
	await editor.focusBlockAtPath([middle], word[0]);
	const range = {
		anchor: { path: [middle], offset: word[0] },
		focus: { path: [middle], offset: word[1] }
	};
	await editor.page.evaluate((range) => (window as any).__test.setSelection(range), range);
}

/** Loads the small-blocks document and finds the middle paragraph's second word: its raw offsets,
 *  and the texts of that paragraph and the next. */
async function wordRow(page: Page, id: RowId) {
	const { editor, middle } = await loadMiddle(page, id);
	const missing = await page.evaluate(
		() => typeof (window as any).__test.pointAtRaw !== 'function'
	);
	if (missing) absent(id, 'the bridge has no pointAtRaw');
	const texts = await textsOf(page, middle, middle + 1);
	const space = texts[0].indexOf(' ');
	const word: [number, number] = [space + 1, texts[0].indexOf(' ', space + 1)];
	if (space < 0 || word[1] < 0) throw new Error(`no second word in ${JSON.stringify(texts[0])}`);
	const taken = texts[0].slice(0, word[0]) + texts[0].slice(word[1]);
	return { editor, middle, word, texts, taken, moved: texts[0].slice(...word) };
}

/** A word dragged past its own paragraph's end, or to just before the next paragraph's first glyph:
 *  the two points whose offset no font metric moves. */
async function dropRow(page: Page, id: RowId, across: boolean): Promise<void> {
	const { editor, middle, word, texts, taken, moved } = await wordRow(page, id);
	const wanted = across ? [taken, moved + texts[1]] : [taken + moved];
	await editRow(editor, id, {
		place: () => selectWord(editor, middle, word, middle + 1),
		key: 'drop',
		press: async () => {
			const from = await pointOn(page, middle, word[0] + 1);
			const to = across
				? await pointOn(page, middle + 1, 0, -2)
				: await pointOn(page, middle, texts[0].length, 4);
			await dragSelection(page, from, to);
		},
		watch: { path: [middle], span: across ? 2 : 1, content: true },
		check: () => textsWrong(page, middle, wanted),
		samples: LEAF_SAMPLES
	});
}

/** A range from the middle paragraph's second word to the second word two paragraphs on, pressed
 *  in its middle paragraph and dragged past the end of the paragraph two below the range. */
async function rangeDragRow(page: Page, id: RowId): Promise<void> {
	const { editor, middle } = await loadMiddle(page, id);
	const texts = await textsOf(page, middle, middle + 4);
	const [from, to] = [texts[0].indexOf(' ') + 1, texts[2].indexOf(' ') + 1];
	const range = {
		anchor: { path: [middle], offset: from },
		focus: { path: [middle + 2], offset: to }
	};
	const wanted = [
		texts[0].slice(0, from) + texts[2].slice(to),
		texts[3],
		texts[4] + texts[0].slice(from),
		texts[1],
		texts[2].slice(0, to)
	];
	await editRow(editor, id, {
		place: async () => {
			await bringIntoView(page, middle, middle + 4);
			await page.evaluate((range) => (window as any).__test.setSelection(range), range);
		},
		key: 'drop',
		press: async () => {
			const at = await pointOn(page, middle + 1, 1);
			await dragSelection(page, at, await pointOn(page, middle + 4, texts[4].length, 4));
		},
		watch: { path: [middle], span: 5, content: true },
		check: () => textsWrong(page, middle, wanted),
		samples: LEAF_SAMPLES
	});
}

/** Shift+ArrowDown from a range across three paragraphs, on screen, set again before each press:
 *  what a key costs while a range's paint takes the mouse. */
async function rangeExtendRow(page: Page, id: RowId): Promise<void> {
	const { editor, middle } = await loadMiddle(page, id);
	const texts = await textsOf(page, middle, middle + 2);
	const range = {
		anchor: { path: [middle], offset: texts[0].indexOf(' ') + 1 },
		focus: { path: [middle + 2], offset: texts[2].indexOf(' ') + 1 }
	};
	await bringIntoView(page, middle, middle + 4);
	const meter = await workMeter(page);
	const press = () => page.keyboard.press('Shift+ArrowDown');
	const samples: number[] = [];
	const work: Work[] = [];
	for (let i = -1; i < RANGE_SAMPLES; i++) {
		await page.evaluate((range) => (window as any).__test.setSelection(range), range);
		await editor.waitForRenderFlush();
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const timed = await timedMove(page, 'arrowdown', press, deadline, meter);
		if ('unheard' in timed) throw new Error('no ArrowDown keydown reached the page');
		if ('unchanged' in timed) {
			if (i < 0) absent(id, 'Shift+ArrowDown left the range where it was');
			throw new Error('Shift+ArrowDown left the range where it was');
		}
		if (i >= 0) samples.push(timed.ms);
		if (i >= 0 && timed.work) work.push(timed.work);
	}
	reportWork(id, work, samples, { blocks: 0, bytes: 0 });
}

/** The same word cut by keys, then pasted at its paragraph's end: the two keys' times summed. */
async function cutPasteRow(page: Page, id: RowId): Promise<void> {
	const { editor, middle, word, taken, moved } = await wordRow(page, id);
	const watch: Watch = { path: [middle], content: true };
	const samples: number[] = [];
	let change: Change = { blocks: 0, bytes: 0 };
	for (let i = -1; i < LEAF_SAMPLES; i++) {
		const loaded = await snapshot(page, watch);
		await selectWord(editor, middle, word, middle);
		await editor.waitForRenderFlush();
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const cut = await timedKey(
			page,
			'x',
			watch,
			() => page.keyboard.press('ControlOrMeta+x'),
			deadline
		);
		if (!('ms' in cut)) absent(id, 'the cut changed nothing');
		await editor.focusBlockAtPath([middle], taken.length);
		await editor.waitForRenderFlush();
		const pasted = await timedKey(page, 'v', watch, () => editor.paste(), deadline);
		if (!('ms' in pasted)) absent(id, 'the paste changed nothing');
		const wrong = await textsWrong(page, middle, [taken + moved]);
		if (wrong !== null) throw new Error(`the cut and paste left ${wrong}`);
		if (i >= 0) samples.push(cut.ms + pasted.ms);
		change = pasted.change;
		await undoTo(editor, watch, loaded);
	}
	await expectRestored(page);
	report(id, samples, change);
}

test.describe('perf a/b: a word dragged, 1 MB of small blocks', () => {
	row('drop-word', async (page) => {
		await dropRow(page, 'drop-word', false);
	});

	row('drop-across', async (page) => {
		await dropRow(page, 'drop-across', true);
	});

	row('cut-paste-word', async (page) => {
		await cutPasteRow(page, 'cut-paste-word');
	});

	row('range-drag', async (page) => {
		await rangeDragRow(page, 'range-drag');
	});

	row('range-extend', async (page) => {
		await rangeExtendRow(page, 'range-extend');
	});
});

/* ---- A finger's range ---- */

/** The bridge calls a finger's row makes: a build with no finger's range has no `ownsRange`. */
const FINGER_BRIDGE = [...BRIDGE, 'pointAtRaw', 'ownsRange'];

/** The small-blocks document with a second line under its middle paragraph, one word long. */
function lastLineBlocks(): string {
	const blocks = smallBlocks().split('\n\n');
	blocks[Math.floor((blocks.length - 1) / 2)] += '\nlast';
	return blocks.join('\n\n');
}

/** Two taps on raw offset `offset` of top-level block `block`: the word under them, held as the
 *  editor's own range, as a long press leaves it. */
async function fingerWord(editor: EditorPage, block: number, offset: number): Promise<void> {
	const page = editor.page;
	await bringIntoView(page, block, block + 1);
	// A tap on a range already held answers it, so every sample starts from a caret.
	await editor.focusBlockAtPath([block], 0);
	const at = await pointOn(page, block, offset);
	// The browser counts taps near each other as one run, so a tap far off starts a fresh one.
	await page.touchscreen.tap(at.x + 400, at.y);
	await page.touchscreen.tap(at.x, at.y);
	await page.touchscreen.tap(at.x, at.y);
	const owns = () => page.evaluate(() => (window as any).__test.ownsRange() as boolean);
	await expect.poll(owns, { timeout: FIRST_DEADLINE_MS }).toBe(true);
}

/** Backspace over a finger's word: the middle paragraph's second word. */
async function fingerBackspaceRow(page: Page, id: RowId): Promise<void> {
	const { editor, middle } = await loadMiddle(page, id, smallBlocks(), PARAGRAPHS, FINGER_BRIDGE);
	const texts = await textsOf(page, middle, middle);
	const space = texts[0].indexOf(' ');
	const end = texts[0].indexOf(' ', space + 1);
	if (space < 0 || end < 0) throw new Error(`no second word in ${JSON.stringify(texts[0])}`);
	await editRow(editor, id, {
		place: () => fingerWord(editor, middle, space + 2),
		key: 'backspace',
		press: () => page.keyboard.press('Backspace'),
		watch: { path: [middle], content: true },
		check: () => textsWrong(page, middle, [texts[0].slice(0, space + 1) + texts[0].slice(end)]),
		samples: LEAF_SAMPLES
	});
}

/** A cut of a finger's word that is the middle paragraph's last line. */
async function fingerCutLineRow(page: Page, id: RowId): Promise<void> {
	const { editor, middle } = await loadMiddle(
		page,
		id,
		lastLineBlocks(),
		PARAGRAPHS,
		FINGER_BRIDGE
	);
	const [own, next] = await textsOf(page, middle, middle + 1);
	const first = own.slice(0, own.lastIndexOf('\n'));
	await editRow(editor, id, {
		place: () => fingerWord(editor, middle, first.length + 2),
		key: 'x',
		press: () => page.keyboard.press('ControlOrMeta+x'),
		watch: { path: [middle], span: 2, content: true },
		// The emptied line goes as the build answers it, an empty block included; the first line and
		// the paragraph under stay.
		check: async () => {
			const texts = await textsOf(page, middle, middle + 2);
			const kept = texts.map((text) => text.trimEnd()).filter((text) => text !== '');
			return kept[0] === first && kept[1] === next
				? null
				: `${JSON.stringify(texts)}, wanted ${JSON.stringify([first, next])}`;
		},
		samples: LEAF_SAMPLES
	});
}

test.describe("perf a/b: a finger's range, 1 MB of small blocks", () => {
	test.use({ hasTouch: true });
	test.beforeEach(({ page }) => skipUnlessSupported(page, 'touch'));

	row('finger-backspace-word', async (page) => {
		await fingerBackspaceRow(page, 'finger-backspace-word');
	});

	row('finger-cut-line', async (page) => {
		await fingerCutLineRow(page, 'finger-cut-line');
	});
});

/* ---- Letters typed into other documents ---- */

/** Lines of JavaScript in a fence, the shape the highlighting rows type into. */
function codeFence(lines: number): string {
	const body = Array.from({ length: lines }, (_, i) => `const value${i} = compute(${i}, "row");`);
	return '```js\n' + body.join('\n') + '\n```\n\nafter\n';
}

/** Footnote-dense prose (the typing harness's bracket rows) with a `[[wiki]]` link in each
 *  paragraph, which stays bracket text on a route without the wiki-link plugin. */
function footnoteDense(bytes: number): string {
	let n = 0;
	return generateTriggerDense('bracket-footnote', bytes).replace(
		/\.\n\n/g,
		() => ` [[Note ${n++}]].\n\n`
	);
}

test.describe('perf a/b: a letter typed into other documents', () => {
	row('blocks-letter', async (page) => {
		const editor = await load(page, 'blocks-letter', smallBlocks());
		await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
		await letterRow(editor, 'blocks-letter', { path: [0] }, TYPED_KEYS);
	});

	row('blocks-letter-10mb', async (page) => {
		const source = generateFixture('many-small-blocks', 10 * FIXTURE_BYTES);
		const editor = await load(page, 'blocks-letter-10mb', source);
		await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
		await letterRow(editor, 'blocks-letter-10mb', { path: [0] }, TYPED_KEYS);
	});

	row('prose-letter', async (page) => {
		const prose = generateFixture('flat-prose', FIXTURE_BYTES);
		const editor = await load(page, 'prose-letter', prose);
		await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
		await letterRow(editor, 'prose-letter', { path: [0] }, TYPED_KEYS);
	});

	row('list-letter', async (page) => {
		const list = generateFixture('giant-single-list', FIXTURE_BYTES);
		const editor = await load(page, 'list-letter', list);
		await editor.focusBlockAtPath([0, 0, 0], Number.MAX_SAFE_INTEGER);
		await letterRow(editor, 'list-letter', { path: [0] }, TYPED_KEYS);
	});

	// Where an older build reads the flush pair as one paragraph, the letter goes in the same place.
	for (const [id, gap] of [
		['table-gap-letter', '\n'],
		['table-flush-letter', '']
	] as const) {
		row(id, async (page) => {
			const rows = Array.from({ length: 5000 }, (_, i) => `| ${i} | x |\n`).join('');
			const editor = await load(page, id, `foo\n${gap}| a | b |\n| - | - |\n${rows}`);
			await editor.focusBlockAtPath([0], 'foo'.length);
			await letterRow(editor, id, { path: [0] }, TYPED_KEYS);
		});
	}

	row('fence-letter', async (page) => {
		const fence = codeFence(60);
		const live = (editor: EditorPage) => editor.goto('?presentationMode=live');
		const needs = [...BRIDGE, 'parkCaretInBlockComponent'];
		const editor = await load(page, 'fence-letter', fence, live, needs);
		const lastLineEnd = fence.indexOf('\n```\n');
		await page.evaluate(
			(offset) => (window as any).__test.parkCaretInBlockComponent([0], offset),
			lastLineEnd
		);
		await letterRow(editor, 'fence-letter', { path: [0] }, TYPED_KEYS);
	});

	// A letter at the end of the fence's last line, or at the start of its first, read on the main
	// thread, since a frame-stopped timer reads a frame whatever the key costs below one.
	const codeRow = (id: RowId, lines: number, at: 'end' | 'start') =>
		row(id, async (page) => {
			const fence = codeFence(lines);
			const live = (editor: EditorPage) => editor.goto('?presentationMode=live');
			const needs = [...BRIDGE, 'parkCaretInBlockComponent'];
			const editor = await load(page, id, fence, live, needs);
			const offset = at === 'end' ? fence.indexOf('\n```\n') : fence.indexOf('\n') + 1;
			await page.evaluate(
				(offset) => (window as any).__test.parkCaretInBlockComponent([0], offset),
				offset
			);
			await letterRow(editor, id, { path: [0] }, TYPED_KEYS, await workMeter(page));
		});
	codeRow('code-letter-500', 500, 'end');
	codeRow('code-letter-2000', 2000, 'end');
	codeRow('code-letter-10000', 10_000, 'end');
	codeRow('code-letter-10000-start', 10_000, 'start');

	// The fence lines the editor draws around a plugin's body, against the code block's own.
	row('fixed-fence-letter', async (page) => {
		const fence = codeFence(500).replace('```js\n', '%%%\n').replace('\n```\n', '\n%%%\n');
		const open = async (editor: EditorPage) => {
			await gotoReady(page, '/test/plugins?seed=fence-lines');
			await editor.setPresentationMode('live');
		};
		const needs = [...BRIDGE, 'parkCaretInBlockComponent', 'setPresentationMode'];
		const editor = await load(page, 'fixed-fence-letter', fence, open, needs);
		const kind = await page.evaluate(() => (window as any).__test.getDocument().children[0].kind);
		if (kind !== 'fence-lines/fixed')
			absent('fixed-fence-letter', 'no `%%%` block type on /test/plugins?seed=fence-lines');
		await page.evaluate(
			(offset) => (window as any).__test.parkCaretInBlockComponent([0], offset),
			fence.indexOf('\n%%%\n')
		);
		await letterRow(editor, 'fixed-fence-letter', { path: [0] }, TYPED_KEYS);
	});

	row('footnote-letter', async (page) => {
		const editor = await load(page, 'footnote-letter', footnoteDense(FIXTURE_BYTES), () =>
			gotoReady(page, '/test/plugins?seed=footnotes')
		);
		// The footnote plugin draws each reference; none drawn means it isn't on this route.
		if ((await page.locator('sup.footnote-ref').count()) === 0)
			absent('footnote-letter', 'no footnote reference was drawn on /test/plugins?seed=footnotes');
		const middle = await page.evaluate(() =>
			Math.floor((window as any).__test.getDocument().children.length / 2)
		);
		const [length] = await bringIntoView(page, middle, middle);
		await editor.focusBlockAtPath([middle], length);
		await letterRow(editor, 'footnote-letter', { path: [middle] }, TYPED_KEYS);
	});

	row('emoji-letter', async (page) => {
		const shortcodes = Array.from({ length: 50 }, () => ':smile:').join(' ');
		const source = `lead\n\n${shortcodes} end\n\ntail\n`;
		const editor = await load(page, 'emoji-letter', source, () =>
			gotoReady(page, '/test/plugins?seed=emoji')
		);
		// The emoji plugin draws each shortcode; none drawn means it isn't on this route.
		if ((await page.locator('.md-emoji-widget').count()) === 0)
			absent('emoji-letter', 'no emoji was drawn on /test/plugins?seed=emoji');
		await editor.focusBlockAtPath([1], Number.MAX_SAFE_INTEGER);
		await letterRow(editor, 'emoji-letter', { path: [1] }, TYPED_KEYS);
	});

	row('occurrence-letter', async (page) => {
		const paragraphs = Array.from({ length: 2000 }, (_, i) => `alpha beta gamma ${i}`);
		const source = `${paragraphs.join('\n\n')}\n`;
		const editor = await load(page, 'occurrence-letter', source, () =>
			gotoReady(page, '/test/plugins?seed=hloccur')
		);
		const middle = 1000;
		await bringIntoView(page, middle, middle);
		// After `alpha`, so each key types into the word whose occurrences are marked.
		await editor.focusBlockAtPath([middle], 'alpha'.length);
		const marked = await page
			.locator('.hl-occurrence')
			.first()
			.waitFor({ timeout: 2000 })
			.then(
				() => true,
				() => false
			);
		if (!marked)
			absent('occurrence-letter', 'no occurrence was marked on /test/plugins?seed=hloccur');
		await letterRow(editor, 'occurrence-letter', { path: [middle] }, TYPED_KEYS);
	});

	// The outline reads each heading through `depends`, so a key asks the heading it typed in.
	row('toc-heading-letter', async (page) => {
		const headings = Array.from({ length: 2000 }, (_, i) => `## Heading ${i}`);
		const source = `[[toc]]\n\n${headings.join('\n\n')}\n`;
		const editor = await load(page, 'toc-heading-letter', source, () =>
			gotoReady(page, '/test/plugins?seed=toc')
		);
		// The outline lists each heading; none listed means it isn't on this route.
		if ((await page.locator('.toc-block-item').count()) === 0)
			absent('toc-heading-letter', 'no outline was drawn on /test/plugins?seed=toc');
		const middle = 1000;
		const [length] = await bringIntoView(page, middle, middle);
		await editor.focusBlockAtPath([middle], length);
		await letterRow(editor, 'toc-heading-letter', { path: [middle] }, TYPED_KEYS);
	});
});

/* ---- One giant list ---- */

const LIST_ITEM = 6;
const ITEM_LEAF = [0, LIST_ITEM, 0];

/** `giant-single-list` with every bullet numbered. */
function orderedList(): string {
	let n = 0;
	return generateFixture('giant-single-list', FIXTURE_BYTES).replace(/^- /gm, () => `${++n}. `);
}

/** 2,000 numbered items with a blank line between each: one list node per item, which an Enter
 *  in the first renumbers all the way down. */
function looseOrderedList(): string {
	return Array.from({ length: 2000 }, (_, i) => `${i + 1}. item ${i}`).join('\n\n') + '\n';
}

/** The raw length of the paragraph at `leaf`, which must be mounted. */
function itemEnd(page: Page, leaf: readonly number[]): Promise<number> {
	return page.evaluate((leaf) => {
		const t = (window as any).__test;
		let node = t.getDocument();
		for (const i of leaf) node = node.children[i];
		if (node.kind !== 'paragraph') throw new Error(`${leaf.join('.')} is a ${node.kind}`);
		if (!t.isBlockMounted(leaf)) throw new Error(`block ${leaf.join('.')} is not mounted`);
		return node.raw.length as number;
	}, leaf);
}

type ListGesture =
	{ key: 'enter'; opened?: boolean } | { key: 'v'; clip: string; opened?: undefined };

/** Enter or a paste at the end of the item paragraph at `leaf`; `opened` presses one Enter first,
 *  untimed, so the timed Enter lands on the empty item it opened. */
async function listRow(
	page: Page,
	id: RowId,
	list: string,
	gesture: ListGesture,
	leaf: readonly number[] = ITEM_LEAF
): Promise<void> {
	const editor = await load(page, id, list);
	const watch = { path: leaf.slice(0, 1) };
	const offset = await itemEnd(page, leaf);
	const enter = () => page.keyboard.press('Enter');
	if (gesture.key === 'v') await editor.seedClipboard(gesture.clip);
	await editRow(editor, id, {
		place: async () => {
			await editor.focusBlockAtPath([...leaf], offset);
			if (!gesture.opened) return;
			const first = await timedKey(page, 'enter', watch, enter, DEADLINE_MS);
			if (!('ms' in first)) throw new Error('the first Enter left the list as it was');
		},
		key: gesture.key,
		press: gesture.key === 'v' ? () => editor.paste() : enter,
		watch,
		samples: LEAF_SAMPLES
	});
}

test.describe('perf a/b: at an item end in a 1 MB list', () => {
	const bullets = () => generateFixture('giant-single-list', FIXTURE_BYTES);

	row('list-enter', async (page) => {
		await listRow(page, 'list-enter', bullets(), { key: 'enter' });
	});

	row('list-enter-exit', async (page) => {
		await listRow(page, 'list-enter-exit', bullets(), { key: 'enter', opened: true });
	});

	row('list-paste-ending', async (page) => {
		await listRow(page, 'list-paste-ending', bullets(), { key: 'v', clip: 'x\n' });
	});

	row('list-paste-text', async (page) => {
		await listRow(page, 'list-paste-text', bullets(), { key: 'v', clip: 'one\ntwo' });
	});

	row('list-paste-blocks', async (page) => {
		await listRow(page, 'list-paste-blocks', bullets(), {
			key: 'v',
			clip: 'one\n\n# two\n\nthree'
		});
	});

	row('list-paste-two-endings', async (page) => {
		await listRow(page, 'list-paste-two-endings', bullets(), { key: 'v', clip: 'x\n\n' });
	});

	row('ordered-enter', async (page) => {
		await listRow(page, 'ordered-enter', orderedList(), { key: 'enter' });
	});

	row('ordered-paste-ending', async (page) => {
		await listRow(page, 'ordered-paste-ending', orderedList(), { key: 'v', clip: 'x\n' });
	});
});

test.describe('perf a/b: at the first item end of a loose list', () => {
	row('ordered-loose-enter', async (page) => {
		await listRow(page, 'ordered-loose-enter', looseOrderedList(), { key: 'enter' }, [0, 0, 0]);
	});
});

/* ---- Tab on list items ---- */

const KEY_PAIRS = 12;
const RANGE_ITEMS = 20;
const LIST_KINDS = ['list', 'paragraph', 'paragraph'];

/** The small-blocks document with its middle block a list of `items` items. */
function listAmidBlocks(items: number): string {
	const blocks = smallBlocks().split('\n\n');
	const list = Array.from({ length: items }, (_, i) => `- item ${i}`);
	blocks[Math.floor((blocks.length - 1) / 2)] = list.join('\n');
	return blocks.join('\n\n');
}

/** Tab, then Shift+Tab, at a caret in the item paragraph at `leaf`. */
async function caretTabRow(page: Page, id: RowId, leaf: readonly number[]): Promise<void> {
	await itemEnd(page, leaf);
	await new EditorPage(page).focusBlockAtPath([...leaf], 1);
	const tab: KeyPair = [
		['Tab', 'tab'],
		['Shift+Tab', 'tab']
	];
	await keyPairRow(page, id, { path: leaf.slice(0, 1) }, tab);
}

/** Two chords and the key each one's keydown names. */
type KeyPair = readonly [
	readonly [chord: string, key: string],
	readonly [chord: string, key: string]
];

/** `KEY_PAIRS` presses of one chord, then the other, at the caret where they start, each key read on
 *  the main thread; every pair must put the bytes back. */
async function keyPairRow(page: Page, id: RowId, watch: Watch, pair: KeyPair): Promise<void> {
	await new EditorPage(page).waitForRenderFlush();
	const meter = await workMeter(page);
	const samples: number[] = [];
	const work: Work[] = [];
	let change: Change = { blocks: 0, bytes: 0 };
	for (let i = -1; i < KEY_PAIRS; i++) {
		for (const [chord, key] of pair) {
			const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
			const press = () => page.keyboard.press(chord);
			const timed = await timedKey(page, key, watch, press, deadline, meter);
			if ('unheard' in timed) throw new Error(`no ${chord} keydown reached the page`);
			if ('unchanged' in timed) {
				if (i < 0) absent(id, `${chord} changed nothing`);
				throw new Error(`${chord} left the watched blocks as they were`);
			}
			if (i >= 0) samples.push(timed.ms);
			if (i >= 0 && timed.work) work.push(timed.work);
			if (chord === pair[0][0]) change = timed.change;
		}
	}
	await expectRestored(page);
	reportWork(id, work, samples, change);
}

/** Selects the item paragraphs from `first` to `last` of the list at block `list`; what it reads
 *  back as where that isn't the range asked. */
async function misselectedItems(
	page: Page,
	list: number,
	first: number,
	last: number
): Promise<string | null> {
	await new EditorPage(page).focusBlockAtPath([list, first, 0], 0);
	const got = await page.evaluate(
		async ({ list, first, last }) => {
			const t = (window as any).__test;
			const end = t.getDocument().children[list].children[last].children[0].raw;
			const range = {
				anchor: { path: [list, first, 0], offset: 0 },
				focus: { path: [list, last, 0], offset: end.replace(/\r?\n$/, '').length }
			};
			if (!(await t.setSelection(range))) return 'declined';
			const sel = t.getSelection();
			const at = (p: { path: number[]; offset: number } | undefined) =>
				p ? `${p.path.join('.')}@${p.offset}` : 'none';
			const wanted = `${at(range.anchor)} to ${at(range.focus)}`;
			const read = `${at(sel?.anchor)} to ${at(sel?.focus)}`;
			return read === wanted ? null : `the selection is ${read}, wanted ${wanted}`;
		},
		{ list, first, last }
	);
	return got === 'declined' ? 'the bridge declined the range' : got;
}

/** Tab over `RANGE_ITEMS` selected items, timed to the frame after the last one moves, so a build
 *  that moves them one write at a time is timed to its end; undone before the next sample. */
async function rangeTabRow(page: Page, id: RowId): Promise<void> {
	const source = listAmidBlocks(RANGE_ITEMS + 1);
	const { editor, middle } = await loadMiddle(page, id, source, LIST_KINDS);
	await bringIntoView(page, middle, middle);
	const watch = { path: [middle] };
	const loaded = await snapshot(page, watch);
	// Each item nested under the first gains two spaces of indent.
	const nested = { ...loaded, bytes: loaded.bytes + 2 * RANGE_ITEMS };
	const meter = await workMeter(page);
	const press = () => page.keyboard.press('Tab');
	const samples: number[] = [];
	const work: Work[] = [];
	let change: Change = { blocks: 0, bytes: 0 };
	for (let i = -1; i < RANGE_SAMPLES; i++) {
		const wrong = await misselectedItems(page, middle, 1, RANGE_ITEMS);
		if (wrong !== null) {
			if (i < 0) absent(id, wrong);
			throw new Error(wrong);
		}
		await editor.waitForRenderFlush();
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const timed = await timedKey(page, 'tab', watch, press, deadline, meter, nested);
		if ('unheard' in timed) throw new Error('no Tab keydown reached the page');
		if ('unchanged' in timed) {
			if (i < 0) absent(id, `Tab over the items never nested all ${RANGE_ITEMS}`);
			throw new Error(`Tab over the items never nested all ${RANGE_ITEMS}`);
		}
		if (i >= 0) samples.push(timed.ms);
		if (i >= 0 && timed.work) work.push(timed.work);
		change = timed.change;
		await undoTo(editor, watch, loaded);
	}
	await expectRestored(page);
	reportWork(id, work, samples, change);
}

test.describe('perf a/b, main thread: Tab on list items', () => {
	row('tab-item', async (page) => {
		const { middle } = await loadMiddle(page, 'tab-item', listAmidBlocks(3), LIST_KINDS);
		await bringIntoView(page, middle, middle);
		await caretTabRow(page, 'tab-item', [middle, 1, 0]);
	});

	row('tab-item-long-list', async (page) => {
		const list = Array.from({ length: 5000 }, (_, i) => `- item ${i}`).join('\n') + '\n';
		await load(page, 'tab-item-long-list', list);
		await caretTabRow(page, 'tab-item-long-list', ITEM_LEAF);
	});

	row('tab-range-20', async (page) => {
		await rangeTabRow(page, 'tab-range-20');
	});
});

/* ---- One giant quote ---- */

// Child `c` of the fixture is the paragraph on line `2c`, after a `> ` marker, with a bare `>`
// line between children. Children 3 to 6 sit in the first screen, so each is mounted at load.
const QUOTE_LINE = (child: number) => 2 * child;
const QUOTE_MARKER = '> ';

/** The edit a row makes to the loaded bytes: `remove` bytes from `at` become `insert`. */
interface Splice {
	at: number;
	remove: number;
	insert: string;
}

/** What is wrong with the source if it isn't the loaded bytes with `splice` applied. */
function splicedOnly(page: Page, splice: Splice): Promise<string | null> {
	return page.evaluate(({ at, remove, insert }) => {
		const w = window as any;
		const before: string = w.__abBefore;
		const wanted = before.slice(0, at) + insert + before.slice(at + remove);
		const after: string = w.__test.getSource().replace(/\s+$/, '');
		if (after === wanted) return null;
		let first = 0;
		while (first < after.length && after[first] === wanted[first]) first++;
		const near = (s: string) => JSON.stringify(s.slice(Math.max(0, first - 20), first + 40));
		return `${near(after)} at byte ${first}, wanted ${near(wanted)}`;
	}, splice);
}

/** Loads the quote and returns the editor, and for a child its text and the middle of it as an
 *  offset in the child and a byte in the document. */
async function loadQuote(page: Page, id: RowId) {
	const source = generateFixture('giant-single-blockquote', FIXTURE_BYTES);
	const editor = await load(page, id, source);
	const lines = source.split('\n');
	const starts: number[] = [];
	let at = 0;
	for (const line of lines) {
		starts.push(at);
		at += line.length + 1;
	}
	const textOf = (child: number) => lines[QUOTE_LINE(child)].slice(QUOTE_MARKER.length);
	const middleOf = (child: number): [offset: number, byte: number] => {
		const offset = textOf(child).length >> 1;
		return [offset, starts[QUOTE_LINE(child)] + QUOTE_MARKER.length + offset];
	};
	const children = [3, 4, 5, 6];
	const wrong = await page.evaluate(
		({ children, texts }) => {
			const t = (window as any).__test;
			const quote = t.getDocument().children[0];
			return children.flatMap((child, i) => {
				if (!t.isBlockMounted([0, child])) return [`child ${child} is not mounted`];
				const raw: string = quote.children[child].raw.replace(/\r?\n$/, '');
				return raw === texts[i] ? [] : [`child ${child} reads ${JSON.stringify(raw.slice(0, 20))}`];
			});
		},
		{ children, texts: children.map(textOf) }
	);
	if (wrong.length > 0) throw new Error(wrong.join('; '));
	return { editor, middleOf };
}

/** Backspace over a range from the middle of child 3 to the middle of child 5. */
async function quoteRemovalRow(page: Page, id: RowId): Promise<void> {
	const { editor, middleOf } = await loadQuote(page, id);
	const [fromOffset, at] = middleOf(3);
	const [toOffset, end] = middleOf(5);
	await editRow(editor, id, {
		place: async () => {
			const range = {
				anchor: { path: [0, 3], offset: fromOffset },
				focus: { path: [0, 5], offset: toOffset }
			};
			await editor.focusBlockAtPath(range.anchor.path, fromOffset);
			const held = await page.evaluate(async (range) => {
				const t = (window as any).__test;
				if (!(await t.setSelection(range))) return false;
				const focus = t.getSelection()?.focus;
				return (
					focus?.path.join() === range.focus.path.join() && focus.offset === range.focus.offset
				);
			}, range);
			if (!held) throw new Error('no range held across children 3 to 5 of the quote');
		},
		key: 'backspace',
		press: () => page.keyboard.press('Backspace'),
		watch: { path: [0, 3], span: 3 },
		check: () => splicedOnly(page, { at, remove: end - at, insert: '' }),
		samples: RANGE_SAMPLES
	});
}

/** `clip` pasted mid-line in child 6 of the quote; `insert` is the bytes it becomes there. */
async function quotePasteRow(page: Page, id: RowId, clip: string, insert: string): Promise<void> {
	const { editor, middleOf } = await loadQuote(page, id);
	const [offset, at] = middleOf(6);
	await editor.seedClipboard(clip);
	await editRow(editor, id, {
		place: () => editor.focusBlockAtPath([0, 6], offset),
		key: 'v',
		press: () => editor.paste(),
		watch: { path: [0, 6] },
		check: () => splicedOnly(page, { at, remove: 0, insert }),
		samples: LEAF_SAMPLES
	});
}

test.describe('perf a/b: in a 1 MB quote', () => {
	row('quote-range-removal', async (page) => {
		await quoteRemovalRow(page, 'quote-range-removal');
	});

	row('quote-paste-text', async (page) => {
		await quotePasteRow(page, 'quote-paste-text', 'one', 'one');
	});

	row('quote-paste-blocks', async (page) => {
		await quotePasteRow(page, 'quote-paste-blocks', 'a\n\nb', 'a\n>\n> b');
	});

	row('quote-replace-all', async (page) => {
		await quoteReplaceAllRow(page, 'quote-replace-all');
	});
});

/* ---- Search ---- */

const SEARCH_SAMPLES = 12;

/** A find bar's query whose matches are a few hundred, and the letter typed next, which narrows
 *  them: the tally changes, so the row can tell when it has settled. */
interface SearchQuery {
	query: string;
	letter: string;
}

const searchQueries: Record<'1mb' | '10mb', SearchQuery> = {
	'1mb': { query: 'alpha bravo ', letter: 'c' },
	'10mb': { query: 'alpha bravo charlie ', letter: 'd' }
};

const SIZES = { '1mb': FIXTURE_BYTES, '10mb': 10 * FIXTURE_BYTES };

function occurrences(source: string, query: string): number {
	let count = 0;
	for (let at = source.indexOf(query); at >= 0; at = source.indexOf(query, at + 1)) count++;
	return count;
}

const tallyOf = (source: string, query: string) => `1 of ${occurrences(source, query)}`;

/** Loads the small-blocks document of `size` and opens the find bar on it. */
async function loadSearch(page: Page, id: RowId, size: keyof typeof SIZES) {
	const source = generateFixture('many-small-blocks', SIZES[size]);
	const editor = await load(page, id, source);
	await openFind(editor);
	return { editor, source };
}

/** Throws unless the find bar's tally reads `tally`. */
async function expectTally(page: Page, tally: string): Promise<void> {
	await expect(page.locator('.search-count')).toHaveText(tally, { timeout: DEADLINE_MS });
}

/** One letter typed after the query in the find bar, timed to the tally settling; each sample
 *  starts from the query alone. */
async function searchQueryRow(page: Page, id: RowId, size: keyof typeof SIZES): Promise<void> {
	const { query, letter } = searchQueries[size];
	await searchKeyRow(page, id, size, { from: query, key: letter, to: query + letter });
}

/** `key` pressed in the find bar holding `from`, timed to the tally `to` reads; each sample starts
 *  from `from` again. */
async function searchKeyRow(
	page: Page,
	id: RowId,
	size: keyof typeof SIZES,
	{ from, key, to }: { from: string; key: string; to: string }
): Promise<void> {
	const { editor, source } = await loadSearch(page, id, size);
	// An empty query counts nothing, and `occurrences` would never end on it.
	const before = from && tallyOf(source, from);
	const after = tallyOf(source, to);
	if (after === '1 of 0') throw new Error(`no match for ${to}`);
	const input = findInput(page);
	const samples: number[] = [];
	for (let i = -1; i < SEARCH_SAMPLES; i++) {
		await input.fill(from);
		if (before) await expectTally(page, before);
		const press = () => page.keyboard.press(key);
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const timed = await timedSettled(page, key.toLowerCase(), after, press, deadline);
		if ('unheard' in timed) throw new Error(`no ${key} keydown reached the page`);
		if ('unchanged' in timed) throw new Error(`the tally never read ${after}`);
		if ((await input.inputValue()) !== to) throw new Error(`the query is not ${to}`);
		if (i >= 0) samples.push(timed.ms);
	}
	await expectRestored(page);
	await editor.waitForRenderFlush();
	report(id, samples, { blocks: 0, bytes: 0 });
}

/** A letter typed at the end of the first block with the find bar open on a query. */
async function searchOpenLetterRow(page: Page, id: RowId, size: keyof typeof SIZES): Promise<void> {
	const { editor, source } = await loadSearch(page, id, size);
	const { query } = searchQueries[size];
	await findInput(page).fill(query);
	await expectTally(page, tallyOf(source, query));
	// The bar scrolled to the first match, which may have unmounted the first block.
	await bringIntoView(page, 0, 0);
	await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
	await letterRow(editor, id, { path: [0] }, TYPED_KEYS);
}

/** Replace All of a query some hundreds of the quote's children hold, by Enter on the bar's All
 *  button, timed to the tally reading the count replaced; each sample undoes to the loaded quote. */
async function quoteReplaceAllRow(page: Page, id: RowId): Promise<void> {
	const source = generateFixture('giant-single-blockquote', FIXTURE_BYTES);
	const editor = await load(page, id, source);
	const [query, template] = ['alpha bravo', 'alpha-bravo'];
	const count = occurrences(source, query);
	const matches = new RegExp(`of ${count}$`);
	await openReplace(editor);
	await findInput(page).fill(query);
	await expect(page.locator('.search-count')).toHaveText(matches, { timeout: DEADLINE_MS });
	await replaceInput(page).fill(template);
	const all = page.getByRole('button', { name: 'All', exact: true });
	const samples: number[] = [];
	for (let i = -1; i < SEARCH_SAMPLES; i++) {
		await all.focus();
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const press = () => page.keyboard.press('Enter');
		const timed = await timedSettled(page, 'enter', `${count} replaced`, press, deadline);
		if ('unheard' in timed) throw new Error('no Enter keydown reached the page');
		if ('unchanged' in timed) throw new Error(`the tally never read ${count} replaced`);
		if (i >= 0) samples.push(timed.ms);
		await editor.focusBlockAtPath([0, 0], 0);
		await editor.undo();
		await expect(page.locator('.search-count')).toHaveText(matches, { timeout: DEADLINE_MS });
	}
	await expectRestored(page);
	await editor.waitForRenderFlush();
	report(id, samples, { blocks: 0, bytes: 0 });
}

test.describe('perf a/b: the find bar open, small blocks', () => {
	row('search-query-1mb', async (page) => {
		await searchQueryRow(page, 'search-query-1mb', '1mb');
	});

	row('search-query-10mb', async (page) => {
		await searchQueryRow(page, 'search-query-10mb', '10mb');
	});

	row('search-open-letter-1mb', async (page) => {
		await searchOpenLetterRow(page, 'search-open-letter-1mb', '1mb');
	});

	row('search-open-letter-10mb', async (page) => {
		await searchOpenLetterRow(page, 'search-open-letter-10mb', '10mb');
	});

	// Shortening the query matches the whole kept text again: the bar's widest pass.
	row('search-backspace-10mb', async (page) => {
		const { query, letter } = searchQueries['10mb'];
		const from = query + letter;
		await searchKeyRow(page, 'search-backspace-10mb', '10mb', {
			from,
			key: 'Backspace',
			to: query
		});
	});

	row('search-first-letter-10mb', async (page) => {
		await searchKeyRow(page, 'search-first-letter-10mb', '10mb', { from: '', key: 'e', to: 'e' });
	});

	row('search-second-letter-10mb', async (page) => {
		await searchKeyRow(page, 'search-second-letter-10mb', '10mb', {
			from: 'e',
			key: 'l',
			to: 'el'
		});
	});
});

/* ---- The runner's speed ---- */

const CALIBRATIONS = 40;

/** A fixed workload the probe brings, the same on every build: strings, objects and a regex, then
 *  300 paragraphs laid out. Returns a number so nothing is optimized away. Runs in the page. */
function calibrationInPage(): number {
	const parts = Array.from({ length: 20_000 }, (_, i) => ({ i, word: `word${i % 97}` }));
	const text = parts.map((part) => part.word).join(' ');
	let sum = text.split(' ').length;
	for (const match of text.matchAll(/w(or)d(\d+)/g)) sum += match[2].length;
	const host = document.createElement('div');
	for (const part of parts.slice(0, 300)) {
		const paragraph = document.createElement('p');
		paragraph.textContent = part.word;
		host.append(paragraph);
	}
	document.body.append(host);
	sum += host.offsetHeight;
	host.remove();
	return sum;
}

// The runner swings between speeds from one round to the next, the same for every row in a round;
// each round's rows divide by this one to cancel it, since it costs the same on every build.
test.describe('perf a/b, main thread: the runner', () => {
	row('calibrate', async (page) => {
		await gotoReady(page, '/test/plugins');
		const meter = await workMeter(page);
		const work: Work[] = [];
		for (let i = -1; i < CALIBRATIONS; i++) {
			const before = await meter();
			await page.evaluate(calibrationInPage);
			if (i >= 0) work.push(workBetween(before, await meter()));
		}
		reportWork('calibrate', work, [], { blocks: 0, bytes: 0 });
	});
});

/* ---- A document of plugin blocks ---- */

const PLUGIN_DOCUMENT_BYTES = 200_000;
const MOVES = 40;
const PROSE = [
	'alpha',
	'bravo',
	'charlie',
	'delta',
	'echo',
	'foxtrot',
	'golf',
	'hotel',
	'india',
	'juliet',
	'kilo',
	'lima',
	'mike',
	'november',
	'oscar',
	'papa'
];

/** A long note in sections of a heading, a paragraph, a box, an alert, an open details, a list and
 *  a paragraph citing a footnote defined under it; each body opens on the word its rows find. */
function pluginDocument(bytes: number): string {
	let n = 0;
	const words = (count: number) =>
		Array.from({ length: count }, () => PROSE[(n = (n * 5 + 3) % PROSE.length)]).join(' ');
	const sections: string[] = [];
	for (let size = 0, i = 0; size < bytes; i++) {
		const section = [
			`## Section ${i} ${words(3)}`,
			`plainbody ${words(36)}.`,
			`:::note\nboxbody ${words(30)}.\n:::`,
			`> [!NOTE]\n> alertbody ${words(30)}.`,
			`<details open>\n<summary>Summary ${words(3)}</summary>\n\ndetailsbody ${words(30)}.\n\n</details>`,
			`- itembody ${words(30)}.\n- ${words(8)}.`,
			`notebody ${words(5)}[^n${i}] ${words(30)}.`,
			`[^n${i}]: ${words(12)}.`
		].join('\n\n');
		sections.push(section);
		size += section.length + 2;
	}
	return sections.join('\n\n') + '\n';
}

interface Leaf {
	path: number[];
	/** Its raw bytes less the line ending they end with. */
	length: number;
	/** The kind of the top-level block it sits in. */
	top: string;
}

/** The first paragraph at or after the document's middle whose bytes hold `marker`. */
function findLeaf(page: Page, marker: string): Promise<Leaf | null> {
	return page.evaluate((marker) => {
		const children = (window as any).__test.getDocument().children;
		const find = (node: any, path: number[]): [number[], any] | null => {
			if (node.kind === 'paragraph' && node.raw.includes(marker)) return [path, node];
			for (const [i, child] of (node.children ?? []).entries()) {
				const found = find(child, [...path, i]);
				if (found) return found;
			}
			return null;
		};
		for (let i = Math.floor(children.length / 2); i < children.length; i++) {
			const found = find(children[i], [i]);
			if (!found) continue;
			const [path, node] = found;
			return { path, length: node.raw.replace(/\r?\n$/, '').length, top: children[i].kind };
		}
		return null;
	}, marker);
}

/** Loads the plugin document on `route` and finds the paragraph `marker` opens; a `nested` one
 *  must sit inside a block other than a quote, or no plugin took its construct on this build. */
async function loadLeaf(
	page: Page,
	id: RowId,
	route: '/test/plugins' | `/test/plugins?${string}`,
	marker: string,
	nested: boolean
): Promise<{ editor: EditorPage; leaf: Leaf }> {
	const source = pluginDocument(PLUGIN_DOCUMENT_BYTES);
	const editor = await load(page, id, source, () => gotoReady(page, route));
	const leaf = await findLeaf(page, marker);
	if (leaf === null) throw new Error(`no paragraph past the middle holds ${marker}`);
	if (nested && (leaf.path.length < 2 || leaf.top === 'blockquote'))
		absent(id, `${marker} sits in a ${leaf.top} at ${leaf.path.join('.')}, no plugin's block`);
	await bringIntoView(page, leaf.path[0], leaf.path[0]);
	return { editor, leaf };
}

/** `TYPED_KEYS` letters mid-paragraph in the paragraph `marker` opens, read on the main thread. */
async function pluginLetterRow(
	page: Page,
	id: RowId,
	marker: string,
	{ nested = false, seed = '' } = {}
): Promise<void> {
	const route = seed === '' ? '/test/plugins' : (`/test/plugins?seed=${seed}` as const);
	const { editor, leaf } = await loadLeaf(page, id, route, marker, nested);
	if (seed === 'footnotes' && (await page.locator('sup.footnote-ref').count()) === 0)
		absent(id, `no footnote reference was drawn on ${route}`);
	await editor.focusBlockAtPath(leaf.path, Math.floor(leaf.length / 2));
	await letterRow(editor, id, { path: leaf.path }, TYPED_KEYS, await workMeter(page));
}

test.describe('perf a/b, main thread: a letter typed in a document of plugin blocks', () => {
	row('plain-letter', async (page) => {
		await pluginLetterRow(page, 'plain-letter', 'plainbody');
	});

	row('box-letter', async (page) => {
		await pluginLetterRow(page, 'box-letter', 'boxbody', { nested: true });
	});

	row('alert-letter', async (page) => {
		await pluginLetterRow(page, 'alert-letter', 'alertbody', { nested: true });
	});

	row('details-letter', async (page) => {
		await pluginLetterRow(page, 'details-letter', 'detailsbody', { nested: true });
	});

	row('notes-plain-letter', async (page) => {
		await pluginLetterRow(page, 'notes-plain-letter', 'plainbody', { seed: 'footnotes' });
	});

	row('notes-ref-letter', async (page) => {
		await pluginLetterRow(page, 'notes-ref-letter', 'notebody', { seed: 'footnotes' });
	});
});

/** `MOVES` presses of ArrowRight from the start of the paragraph `marker` opens, with the word
 *  under the caret marked wherever it repeats; the caret must end `MOVES` + 1 characters in. */
async function moveRow(page: Page, id: RowId, marker: string, nested = false): Promise<void> {
	const route = '/test/plugins?seed=hloccur';
	const { editor, leaf } = await loadLeaf(page, id, route, marker, nested);
	if (leaf.length <= MOVES + 1) throw new Error(`${marker}'s paragraph is ${leaf.length} long`);
	// Inside the word after the marker, which the document repeats, so marks must be drawn.
	await editor.focusBlockAtPath(leaf.path, marker.length + 2);
	const marked = await page
		.waitForFunction(() => document.querySelector('.hl-occurrence') !== null, null, {
			timeout: 5000
		})
		.then(
			() => true,
			() => false
		);
	if (!marked) absent(id, `no occurrence was marked on ${route}`);
	await editor.focusBlockAtPath(leaf.path, 0);
	await editor.waitForRenderFlush();
	const meter = await workMeter(page);
	const press = () => page.keyboard.press('ArrowRight');
	const samples: number[] = [];
	const work: Work[] = [];
	for (let i = -1; i < MOVES; i++) {
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const timed = await timedMove(page, 'arrowright', press, deadline, meter);
		if ('unheard' in timed) throw new Error('no ArrowRight keydown reached the page');
		if ('unchanged' in timed) {
			if (i < 0) absent(id, 'ArrowRight left the caret where it was');
			throw new Error('ArrowRight left the caret where it was');
		}
		if (i >= 0) samples.push(timed.ms);
		if (i >= 0 && timed.work) work.push(timed.work);
	}
	const moved = await page.evaluate((path) => {
		const focus = (window as any).__test.getSelection()?.focus;
		return focus?.path.join('.') === path.join('.') ? (focus.offset as number) : -1;
	}, leaf.path);
	if (moved !== MOVES + 1) throw new Error(`the caret ended at ${moved}, not ${MOVES + 1}`);
	reportWork(id, work, samples, { blocks: 0, bytes: moved });
}

test.describe('perf a/b, main thread: ArrowRight with occurrences marked', () => {
	row('move-paragraph', async (page) => {
		await moveRow(page, 'move-paragraph', 'plainbody');
	});

	row('move-box', async (page) => {
		await moveRow(page, 'move-box', 'boxbody', true);
	});

	row('move-item', async (page) => {
		await moveRow(page, 'move-item', 'itembody', true);
	});
});

/* ---- A letter after a pause ---- */

// Past the 250 ms pause that ends a typing run, so the next letter opens an undo entry.
const PAUSE_MS = 450;

/** `TYPED_KEYS` letters at the end of the first block of `bytes` of small blocks, read on the main
 *  thread: each after a pause, so each opens an undo entry, or all in one run, which opens one. */
/** Letters at the end of the first block of 10 MB of small blocks, each after the document is
 *  loaded again with its own bytes and a pause: the first letter after a load, read on the main thread. */
async function reloadRow(page: Page, id: RowId, keys: number): Promise<void> {
	const editor = await load(page, id, generateFixture('many-small-blocks', 10 * FIXTURE_BYTES));
	const reload = async () => {
		await page.evaluate(() => {
			const t = (window as any).__test;
			return t.setSource(t.getSource());
		});
		await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
		await page.waitForTimeout(PAUSE_MS);
	};
	await letterRow(editor, id, { path: [0] }, keys, await workMeter(page), reload);
}

async function pauseRow(page: Page, id: RowId, bytes: number, paused: boolean): Promise<void> {
	const editor = await load(page, id, generateFixture('many-small-blocks', bytes), undefined, [
		...BRIDGE,
		'undoDepth'
	]);
	await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
	const depth = () => page.evaluate(() => (window as any).__test.undoDepth() as number);
	const from = await depth();
	const pause = paused ? () => page.waitForTimeout(PAUSE_MS) : undefined;
	await letterRow(editor, id, { path: [0] }, TYPED_KEYS, await workMeter(page), pause);
	const entries = (await depth()) - from;
	const wanted = paused ? TYPED_KEYS + 1 : 1;
	if (entries !== wanted)
		throw new Error(`the letters opened ${entries} undo entries, not ${wanted}`);
}

const LANDINGS = 5;

/** The main-thread time from a burst's last letter in a 10,000-line fence to the frame after its
 *  pause, when a build draws the exact colours the burst's keys held back. */
async function landingRow(page: Page, id: RowId): Promise<void> {
	const fence = codeFence(10_000);
	const live = (editor: EditorPage) => editor.goto('?presentationMode=live');
	const editor = await load(page, id, fence, live, [...BRIDGE, 'parkCaretInBlockComponent']);
	await page.evaluate(
		(offset) => (window as any).__test.parkCaretInBlockComponent([0], offset),
		fence.indexOf('\n```\n')
	);
	const meter = await workMeter(page);
	const watch = { path: [0] };
	const work: Work[] = [];
	const frames: number[] = [];
	const base = await snapshot(page, watch);
	let typed = 0;
	for (let i = -1; i < LANDINGS; i++) {
		await editor.typeSlowly('xyz');
		typed += 3;
		await page.waitForFunction(
			({ path, bytes }) =>
				(window as any).__test.getDocument().children[path[0]].raw.length >= bytes,
			{ path: watch.path, bytes: base.bytes + typed },
			{ timeout: DEADLINE_MS }
		);
		const before = await meter();
		const start = Date.now();
		await page.waitForTimeout(PAUSE_MS);
		await page.evaluate(
			() =>
				new Promise<void>((done) =>
					requestAnimationFrame(() => requestAnimationFrame(() => done()))
				)
		);
		if (i < 0) continue;
		work.push(workBetween(before, await meter()));
		frames.push(Date.now() - start);
	}
	const end = await snapshot(page, watch);
	reportWork(id, work, frames, { blocks: end.blocks - base.blocks, bytes: end.bytes - base.bytes });
}

test.describe('perf a/b, main thread: the colours landing after a burst in a big fence', () => {
	row('code-colours-10000', async (page) => {
		await landingRow(page, 'code-colours-10000');
	});
});

test.describe('perf a/b, main thread: a letter typed after a pause', () => {
	row('pause-letter-10mb', async (page) => {
		await pauseRow(page, 'pause-letter-10mb', 10 * FIXTURE_BYTES, true);
	});

	row('pause-run-letter-10mb', async (page) => {
		await pauseRow(page, 'pause-run-letter-10mb', 10 * FIXTURE_BYTES, false);
	});

	row('pause-letter-1mb', async (page) => {
		await pauseRow(page, 'pause-letter-1mb', FIXTURE_BYTES, true);
	});

	row('pause-reload-letter-10mb', async (page) => {
		await reloadRow(page, 'pause-reload-letter-10mb', 10);
	});
});

/* ---- The first mount ---- */

const MOUNT_BLOCKS = 392_000;
const MOUNT_SAMPLES = 3;
const MOUNT_DEADLINE_MS = 300_000;

/** Loads `blocks` short paragraphs, a few citing footnotes, and resolves to the ms to the frame after
 *  block 0 shows (with `notes`, its first reference numbered 1), or null past `deadline`. */
async function mountInPage(args: {
	blocks: number;
	notes: boolean;
	deadline: number;
}): Promise<number | null> {
	const parts = ['Body has a note[^a] and another[^b] here.'];
	for (let i = 1; i < args.blocks - 2; i++)
		parts.push(i % 1000 === 0 ? `Filler ${i} cites[^r${i % 50}].` : `Filler paragraph ${i}.`);
	parts.push('[^a]: First note.', '[^b]: Second note.');
	const source = parts.join('\n\n') + '\n';
	const first = () => document.querySelector("[data-block-path='[0]']");
	const shown = args.notes
		? () => first()?.querySelector('.footnote-ref')?.textContent?.trim() === '1'
		: () => first()?.textContent?.includes('Body has') === true;
	const start = performance.now();
	void (window as any).__test.setSource(source);
	while (!shown()) {
		if (performance.now() - start > args.deadline) return null;
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
	await new Promise((resolve) => requestAnimationFrame(resolve));
	return performance.now() - start;
}

/** The first mount timed on a fresh page each sample, since a load into an editor that has shown a
 *  document before is no first mount; `samples` are wall ms and `work` the main thread's share. */
async function mountRow(open: Open, id: RowId, seed: string, notes: boolean): Promise<void> {
	const samples: number[] = [];
	const work: Work[] = [];
	for (let i = -1; i < MOUNT_SAMPLES; i++) {
		const context = await open();
		try {
			const page = await context.newPage();
			await gotoReady(page, `/test/plugins?seed=${seed}`);
			await new EditorPage(page).waitForRenderFlush();
			const meter = await workMeter(page);
			const before = await meter();
			const args = { blocks: MOUNT_BLOCKS, notes, deadline: MOUNT_DEADLINE_MS };
			const ms = await page.evaluate(mountInPage, args);
			if (ms === null) {
				const missing = notes ? 'no reference in block 0 was numbered 1' : 'block 0 never showed';
				if (i < 0) absent(id, missing);
				throw new Error(missing);
			}
			const spent = workBetween(before, await meter());
			if (i >= 0) samples.push(ms);
			if (i >= 0) work.push(spent);
		} finally {
			await context.close();
		}
	}
	const p50Ms = percentileMs(samples, 50);
	const change = { blocks: MOUNT_BLOCKS, bytes: 0 };
	write(id, { samples, p50Ms, p95Ms: percentileMs(samples, 95), change, work });
}

test.describe('perf a/b, main thread: the first mount of 392k blocks citing footnotes', () => {
	row('mount-plain', async (_page, open) => {
		await mountRow(open, 'mount-plain', 'callout', false);
	});

	row('mount-footnotes', async (_page, open) => {
		await mountRow(open, 'mount-footnotes', 'footnotes-ref', true);
	});
});

/* ---- The keystroke gate's documents ---- */

// The letters `perf-gate.perf.spec.ts` times, read on the main thread: its GATED_ROWS at the end of
// block 0, its CONTAINER_INTERIOR_ROWS at a container's first leaf, and its READING_ROWS below.
const GATE_SHAPES: Array<[id: RowId, shape: FixtureShape, bytes: number, live?: true]> = [
	['letter-flat-prose-1mb', 'flat-prose', FIXTURE_BYTES],
	['letter-nested-containers-1mb', 'nested-containers', FIXTURE_BYTES],
	['letter-reference-heavy-1mb', 'reference-heavy', FIXTURE_BYTES],
	['letter-table-heavy-1mb', 'table-heavy', FIXTURE_BYTES],
	['letter-many-small-blocks-1mb', 'many-small-blocks', FIXTURE_BYTES],
	['letter-giant-single-list-10mb', 'giant-single-list', 10 * FIXTURE_BYTES],
	['letter-giant-single-blockquote-10mb', 'giant-single-blockquote', 10 * FIXTURE_BYTES],
	['letter-giant-single-table-10mb', 'giant-single-table', 10 * FIXTURE_BYTES],
	['letter-flat-prose-10mb', 'flat-prose', 10 * FIXTURE_BYTES],
	['letter-many-small-blocks-10mb', 'many-small-blocks', 10 * FIXTURE_BYTES],
	['letter-reference-heavy-10mb', 'reference-heavy', 10 * FIXTURE_BYTES],
	['letter-flat-prose-1mb-live', 'flat-prose', FIXTURE_BYTES, true],
	['letter-nested-containers-1mb-live', 'nested-containers', FIXTURE_BYTES, true]
];

const INTERIOR_SHAPES: Array<[id: RowId, shape: FixtureShape, leaf: number[], bytes: number]> = [
	['interior-giant-single-list-1mb', 'giant-single-list', [0, 0, 0], FIXTURE_BYTES],
	['interior-giant-single-blockquote-1mb', 'giant-single-blockquote', [0, 0], FIXTURE_BYTES],
	['interior-giant-single-table-1mb', 'giant-single-table', [0, 0, 0], FIXTURE_BYTES],
	['interior-giant-single-list-10mb', 'giant-single-list', [0, 0, 0], 10 * FIXTURE_BYTES]
];

const READS = [...BRIDGE, 'startPositionReads', 'stopPositionReads'];

/** What is wrong with the listener's reads, if it didn't place a byte for each of `edits`. */
async function readsWrong(page: Page, edits: number): Promise<string | null> {
	const reads: (number | null)[] = await page.evaluate(() =>
		(window as any).__test.stopPositionReads()
	);
	return reads.length >= edits && !reads.includes(null)
		? null
		: `the listener placed ${reads.filter((at) => at !== null).length} of ${edits} edits`;
}

test.describe("perf a/b, main thread: a letter typed in the keystroke gate's documents", () => {
	for (const [id, shape, bytes, live] of GATE_SHAPES) {
		row(id, async (page) => {
			const open = (editor: EditorPage) => editor.goto(live ? '?presentationMode=live' : '');
			const editor = await load(page, id, typingFixture(shape, bytes), open);
			await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
			await letterRow(editor, id, { path: [0] }, TYPED_KEYS, await workMeter(page));
		});
	}

	for (const [id, shape, leaf, bytes] of INTERIOR_SHAPES) {
		row(id, async (page) => {
			const editor = await load(page, id, generateFixture(shape, bytes));
			await editor.focusBlockAtPath(leaf, Number.MAX_SAFE_INTEGER);
			await letterRow(editor, id, { path: [0] }, TYPED_KEYS, await workMeter(page));
		});
	}

	for (const [id, bytes] of [
		['reading-many-small-blocks-1mb', FIXTURE_BYTES],
		['reading-many-small-blocks-10mb', 10 * FIXTURE_BYTES]
	] as const) {
		row(id, async (page) => {
			const source = generateFixture('many-small-blocks', bytes);
			const editor = await load(page, id, source, undefined, READS);
			await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
			await page.evaluate(() => (window as any).__test.startPositionReads());
			await letterRow(editor, id, { path: [0] }, TYPED_KEYS, await workMeter(page));
			const wrong = await readsWrong(page, TYPED_KEYS + 1);
			if (wrong !== null) throw new Error(wrong);
		});
	}

	// Enter opens the paragraph untimed, and the letter that fills it is the timed key.
	row('reading-new-paragraph', async (page) => {
		const editor = await load(page, 'reading-new-paragraph', smallBlocks(), undefined, READS);
		await page.evaluate(() => (window as any).__test.startPositionReads());
		const blocks = (await snapshot(page, { path: [0] })).blocks;
		await editRow(editor, 'reading-new-paragraph', {
			place: async () => {
				await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
				await page.keyboard.press('Enter');
				await page.waitForFunction(
					(n) => (window as any).__test.getDocument().children.length === n,
					blocks + 1
				);
			},
			key: 'x',
			press: () => page.keyboard.press('x'),
			watch: { path: [1] },
			samples: LEAF_SAMPLES,
			meter: await workMeter(page)
		});
		const reads: (number | null)[] = await page.evaluate(() =>
			(window as any).__test.stopPositionReads()
		);
		// An undo's edit names no block, so only the letters' reads place a byte.
		const placed = reads.filter((at) => at !== null && at > 0).length;
		if (placed < LEAF_SAMPLES + 1) throw new Error(`the listener placed ${placed} new paragraphs`);
	});
});

/* ---- A deep quote, a split, an undo ---- */

const QUOTE_DEPTH = 6;

/** A quote six deep holding 500 paragraphs, over 1 MB of small blocks. */
function deepQuote(): string {
	const marker = '> '.repeat(QUOTE_DEPTH);
	const lines = Array.from({ length: 500 }, (_, i) => `${marker}deep paragraph ${i} of the quote`);
	return lines.join(`\n${marker.trimEnd()}\n`) + '\n\n' + smallBlocks();
}

/** The bytes the source grew by since the load. */
const grownSinceLoad = (page: Page): Promise<number> =>
	page.evaluate(() => {
		const w = window as any;
		return w.__test.getSource().replace(/\s+$/, '').length - w.__abBefore.length;
	});

/** Ctrl+Z on a letter typed at the end of the first block, timed to the block losing it, with
 *  `peers` peer letters written mid-document between the letter and the undo. */
async function undoRow(page: Page, id: RowId, peers: number): Promise<void> {
	const needs = peers > 0 ? [...BRIDGE, 'peerWrite'] : BRIDGE;
	const editor = await load(page, id, smallBlocks(), undefined, needs);
	const at = await middleSpace(page);
	const watch = { path: [0] };
	const loaded = await snapshot(page, watch);
	await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
	const meter = await workMeter(page);
	const samples: number[] = [];
	const work: Work[] = [];
	for (let i = -1; i < LEAF_SAMPLES; i++) {
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		const typed = await timedKey(page, 'x', watch, () => page.keyboard.press('x'), deadline);
		if (!('ms' in typed)) throw new Error('a typed letter left the first block as it was');
		await page.evaluate(
			({ at, peers }) => {
				for (let k = 0; k < peers; k++) (window as any).__test.peerWrite(at, at, 'p');
			},
			{ at, peers }
		);
		await editor.waitForRenderFlush();
		const press = () => page.keyboard.press('ControlOrMeta+z');
		const timed = await timedKey(page, 'z', watch, press, deadline, meter, loaded);
		if ('unheard' in timed) throw new Error('no Ctrl+Z keydown reached the page');
		if ('unchanged' in timed) throw new Error('Ctrl+Z never took the letter back');
		if (i >= 0) samples.push(timed.ms);
		if (i >= 0 && timed.work) work.push(timed.work);
	}
	const grown = await grownSinceLoad(page);
	const wanted = peers * (LEAF_SAMPLES + 1);
	if (grown !== wanted) throw new Error(`the document grew ${grown} bytes, not ${wanted}`);
	reportWork(id, work, samples, { blocks: 0, bytes: grown });
}

/** 5,000 items, the seventh holding a nested item under a blank line. */
function looseNestedList(): string {
	const items = Array.from({ length: 5000 }, (_, i) => `- item ${i}`);
	items[LIST_ITEM] += '\n\n  - nested';
	return items.join('\n') + '\n';
}

test.describe('perf a/b, main thread: a deep quote, a split, an undo', () => {
	row('deep-quote-letter', async (page) => {
		const editor = await load(page, 'deep-quote-letter', deepQuote());
		const leaf = await page.evaluate(() => {
			const path = [0];
			let node = (window as any).__test.getDocument().children[0];
			while (node.kind === 'blockquote') {
				node = node.children[0];
				path.push(0);
			}
			return path;
		});
		if (leaf.length !== QUOTE_DEPTH + 1) throw new Error(`the quote is ${leaf.length - 1} deep`);
		await editor.focusBlockAtPath(leaf, Number.MAX_SAFE_INTEGER);
		await letterRow(editor, 'deep-quote-letter', { path: [0] }, TYPED_KEYS, await workMeter(page));
	});

	row('prose-split-10mb', async (page) => {
		const prose = generateFixture('flat-prose', 10 * FIXTURE_BYTES);
		const editor = await load(page, 'prose-split-10mb', prose);
		await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
		const split: KeyPair = [
			['Enter', 'enter'],
			['Backspace', 'backspace']
		];
		await keyPairRow(page, 'prose-split-10mb', { path: [0], span: 2 }, split);
	});

	row('undo-letter', async (page) => {
		await undoRow(page, 'undo-letter', 0);
	});

	row('shift-tab-loose-item', async (page) => {
		const editor = await load(page, 'shift-tab-loose-item', looseNestedList());
		const leaf = [0, LIST_ITEM, 1, 0, 0];
		await itemEnd(page, leaf);
		await editRow(editor, 'shift-tab-loose-item', {
			place: () => editor.focusBlockAtPath(leaf, 1),
			key: 'tab',
			press: () => page.keyboard.press('Shift+Tab'),
			watch: { path: [0] },
			samples: LEAF_SAMPLES,
			meter: await workMeter(page)
		});
	});
});

/* ---- A copy right after a write ---- */

// The shapes of `perf-gate.perf.spec.ts`'s first copies, and the text block of each one's child.
const COPY_SHAPES: Array<
	[id: RowId, shape: FixtureShape, bytes: number, leaf: (child: number) => number[]]
> = [
	['copy-first-many-small-blocks-1mb', 'many-small-blocks', FIXTURE_BYTES, (c) => [c]],
	[
		'copy-first-giant-single-blockquote-1mb',
		'giant-single-blockquote',
		FIXTURE_BYTES,
		(c) => [0, c]
	],
	['copy-first-giant-single-list-1mb', 'giant-single-list', FIXTURE_BYTES, (c) => [0, c, 0]],
	['copy-first-giant-single-list-10mb', 'giant-single-list', 10 * FIXTURE_BYTES, (c) => [0, c, 0]]
];

/** Ctrl+C, timed in the page from its keydown to the `copy` event's end and on the main thread to
 *  the frame after; null when no copy came. */
async function timedCopy(page: Page, meter: Meter, deadline: number) {
	await page.evaluate((deadline) => {
		const w = window as any;
		w.__ab.copied = new Promise((done) => {
			let start = 0;
			const onKey = (e: KeyboardEvent) => {
				if (e.key.toLowerCase() === 'c') start = performance.now();
			};
			const unheard = setTimeout(() => done(null), deadline);
			window.addEventListener('keydown', onKey, true);
			// Bubbling to the window, so it reads what the editor's own handler wrote.
			const onCopy = (e: ClipboardEvent) => {
				const ms = performance.now() - start;
				const text = e.clipboardData?.getData('text/plain') ?? '';
				clearTimeout(unheard);
				window.removeEventListener('keydown', onKey, true);
				requestAnimationFrame(() => done({ ms, text }));
			};
			window.addEventListener('copy', onCopy, { once: true });
		});
	}, deadline);
	const before = await meter();
	await page.keyboard.press('ControlOrMeta+c');
	const copied: { ms: number; text: string } | null = await page.evaluate(
		() => (window as any).__ab.copied
	);
	return copied && { ...copied, work: workBetween(before, await meter()) };
}

/** A letter typed at the end of child 0 and taken back by Backspace, then Ctrl+C over the middle
 *  of child 3 to the middle of child 4: the first copy after a write. */
async function copyFirstRow(
	page: Page,
	id: RowId,
	source: string,
	leaf: (child: number) => number[]
): Promise<void> {
	const editor = await load(page, id, source);
	const middle = (path: number[]) =>
		page.evaluate((path) => {
			let node = (window as any).__test.getDocument();
			for (const i of path) node = node.children[i];
			return (node.raw.replace(/\r?\n$/, '').length as number) >> 1;
		}, path);
	const range = {
		anchor: { path: leaf(3), offset: await middle(leaf(3)) },
		focus: { path: leaf(4), offset: await middle(leaf(4)) }
	};
	const watch = { path: [0] };
	const meter = await workMeter(page);
	const frames: number[] = [];
	const work: Work[] = [];
	let copied = 0;
	for (let i = -1; i < LEAF_SAMPLES; i++) {
		const deadline = i < 0 ? FIRST_DEADLINE_MS : DEADLINE_MS;
		await editor.focusBlockAtPath(leaf(0), Number.MAX_SAFE_INTEGER);
		for (const key of ['x', 'Backspace']) {
			const press = () => page.keyboard.press(key);
			const typed = await timedKey(page, key.toLowerCase(), watch, press, deadline);
			if (!('ms' in typed)) throw new Error(`${key} left the first block as it was`);
		}
		await editor.focusBlockAtPath(range.anchor.path, range.anchor.offset);
		const held = await page.evaluate(async (range) => {
			const t = (window as any).__test;
			return (
				(await t.setSelection(range)) &&
				t.getSelection()?.focus.path.join() === range.focus.path.join()
			);
		}, range);
		if (!held) {
			if (i < 0) absent(id, 'no range held across children 3 and 4');
			throw new Error('no range held across children 3 and 4');
		}
		await editor.waitForRenderFlush();
		const timed = await timedCopy(page, meter, deadline);
		if (timed === null || timed.text === '') throw new Error('Ctrl+C copied nothing');
		if (i < 0) continue;
		frames.push(timed.ms);
		work.push(timed.work);
		copied = timed.text.length;
	}
	await expectRestored(page);
	reportWork(id, work, frames, { blocks: 0, bytes: copied });
}

test.describe('perf a/b, main thread: a copy right after a write', () => {
	for (const [id, shape, bytes, leaf] of COPY_SHAPES) {
		row(id, (page) => copyFirstRow(page, id, generateFixture(shape, bytes), leaf));
	}
});

/* ---- Beside a peer ---- */

/** A peer's letter written mid-document, by the bridge, timed from the write to the next frame. */
async function peerWriteRow(page: Page, id: RowId, source: string): Promise<void> {
	const editor = await load(page, id, source, undefined, [...BRIDGE, 'peerWrite']);
	const at = await middleSpace(page);
	const meter = await workMeter(page);
	const frames: number[] = [];
	const work: Work[] = [];
	for (let i = -1; i < LEAF_SAMPLES; i++) {
		await editor.waitForRenderFlush();
		const before = await meter();
		const ms = await page.evaluate(
			(at) =>
				new Promise<number>((done) => {
					const start = performance.now();
					(window as any).__test.peerWrite(at, at, 'p');
					requestAnimationFrame(() => done(performance.now() - start));
				}),
			at
		);
		if (i < 0) continue;
		work.push(workBetween(before, await meter()));
		frames.push(ms);
	}
	const grown = await grownSinceLoad(page);
	if (grown !== LEAF_SAMPLES + 1) throw new Error(`the peer's letters added ${grown} bytes`);
	reportWork(id, work, frames, { blocks: 0, bytes: grown });
}

test.describe('perf a/b, main thread: beside a peer', () => {
	row('peer-write', (page) => peerWriteRow(page, 'peer-write', smallBlocks()));

	row('peer-write-list', (page) =>
		peerWriteRow(page, 'peer-write-list', generateFixture('giant-single-list', FIXTURE_BYTES))
	);

	row('peer-letter', async (page) => {
		const editor = await load(page, 'peer-letter', smallBlocks(), undefined, [
			...BRIDGE,
			'peerWrite'
		]);
		const at = await middleSpace(page);
		await editor.focusBlockAtPath([0], Number.MAX_SAFE_INTEGER);
		const peer = async () => {
			await page.evaluate((at) => (window as any).__test.peerWrite(at, at, 'p'), at);
			await editor.waitForRenderFlush();
		};
		// A letter and a peer's letter for every key, the peer's a block the key doesn't watch.
		const check = async () => {
			const grown = await grownSinceLoad(page);
			const wanted = 2 * (TYPED_KEYS + 1);
			return grown === wanted ? null : `${grown} more bytes, not ${wanted}`;
		};
		await letterRow(
			editor,
			'peer-letter',
			{ path: [0] },
			TYPED_KEYS,
			await workMeter(page),
			peer,
			check
		);
	});

	row('peer-undo', async (page) => {
		await undoRow(page, 'peer-undo', 50);
	});
});
