/**
 * GitHub's own rendering of a pinned set of documents. GitHub renders a file, so the documents sit
 * in batch files a separator paragraph apart (`github-answers/*.md`), and `answers.json` holds the
 * HTML GitHub's contents API returned for each file. A document shares a file only where cmark-gfm
 * renders it identically inside the batch and alone (`batchDocuments`).
 */
import { readFileSync } from 'node:fs';
import { collectFiles } from '../invariants/lint/scan-source';

export const ANSWERS_DIR = 'src/lib/test/gfm-conformance/github-answers/';

export interface PinnedDocument {
	id: number;
	source: string;
	/** GitHub's HTML for this document alone. */
	html: string;
}

/** The separator paragraph before document `id`; a file opens with one, so it holds no front matter. */
export function separator(id: number): string {
	return `docsplit${String(id).padStart(4, '0')}`;
}

/** Every pinned document with GitHub's answer for it. */
export function loadPinnedDocuments(): PinnedDocument[] {
	const answers: Record<string, string> = JSON.parse(
		readFileSync(ANSWERS_DIR + 'answers.json', 'utf8')
	);
	return batchFiles().flatMap((file) => {
		const sources = splitSource(readFileSync(ANSWERS_DIR + file, 'utf8'));
		const html = splitHtml(answers[file]);
		if (html.length !== sources.length) {
			throw new Error(`${file}: ${sources.length} documents but ${html.length} rendered`);
		}
		return sources.map(({ id, source }, i) => ({ id, source, html: html[i] }));
	});
}

/** The batch files' names, in order. */
export function batchFiles(): string[] {
	return collectFiles(ANSWERS_DIR, { extensions: ['.md'] }).map((file) =>
		file.slice(ANSWERS_DIR.length)
	);
}

/** A batch file's text: each document after its separator and a blank line, the last document's
 *  bytes ending the file, so a construct left open there runs to the end as it does alone. */
export function joinBatch(documents: { id: number; source: string }[]): string {
	return documents.map(({ id, source }) => `${separator(id)}\n\n${source}`).join('\n\n');
}

export function splitSource(text: string): { id: number; source: string }[] {
	const parts = text.split(/(?:^|\n\n)docsplit(\d{4})\n\n/);
	const documents: { id: number; source: string }[] = [];
	for (let i = 1; i < parts.length; i += 2) {
		documents.push({ id: Number(parts[i]), source: parts[i + 1] });
	}
	return documents;
}

/** The HTML between separator paragraphs, GitHub's `dir` attribute or none. */
export function splitHtml(html: string): string[] {
	return html.split(/<p(?: dir="auto")?>docsplit\d{4}<\/p>/).slice(1);
}

/** Groups documents into files where each renders under `render` (cmark-gfm) as it does alone;
 *  a document that breaks every batch it joins gets a file of its own. */
export function batchDocuments(
	documents: Doc[],
	render: (sources: string[]) => string[],
	perBatch: number
): { files: Doc[][]; inexact: number[] } {
	const alone = new Map(
		render(documents.map(({ source }) => source)).map((html, i) => [
			documents[i].id,
			comparable(html)
		])
	);
	const files: Doc[][] = [];
	const breaks = new Map<number, number>();
	// A document that may define a link label shares batches only with others that may, so a
	// reference elsewhere stays as unresolved as it is alone.
	const defines = ({ source }: Doc) => source.includes(']:');
	let pool = documents;
	while (pool.length > 0) {
		const batches = [
			...batchesOf(
				pool.filter((doc) => !defines(doc)),
				breaks,
				perBatch
			),
			...batchesOf(pool.filter(defines), breaks, perBatch)
		];
		const rendered = render(batches.map(joinBatch));
		pool = [];
		batches.forEach((batch, b) => {
			const segments = splitHtml(rendered[b]);
			const broken = batch.findIndex(({ id }, i) => comparable(segments[i]) !== alone.get(id));
			if (broken === -1) return files.push(batch);
			const doc = batch[broken];
			breaks.set(doc.id, (breaks.get(doc.id) ?? 0) + 1);
			if (breaks.get(doc.id) === 1) pool.push(doc);
			else files.push([doc]);
			pool.push(...batch.filter((_, i) => i !== broken));
		});
	}
	const solos = files.filter((file) => file.length === 1).map(([doc]) => doc);
	const soloHtml = render(solos.map((doc) => joinBatch([doc])));
	const inexact = solos
		.filter(({ id }, i) => comparable(splitHtml(soloHtml[i])[0]) !== alone.get(id))
		.map(({ id }) => id);
	return { files, inexact };
}

/** A rendering up to where its links point: a definition in another document of the batch may
 *  redirect a reference this one resolves itself, which no outline reads. */
function comparable(html: string | undefined): string | undefined {
	return html?.trim().replace(/ (href|src|title)="[^"]*"/g, '');
}

type Doc = { id: number; source: string };

/** A document that broke a batch once, by running on into what followed, ends the next one. */
function batchesOf(documents: Doc[], breaks: Map<number, number>, perBatch: number): Doc[][] {
	const enders = documents.filter(({ id }) => breaks.has(id));
	const rest = documents.filter(({ id }) => !breaks.has(id));
	const batches: Doc[][] = [];
	while (rest.length > 0 || enders.length > 0) {
		const batch = rest.splice(0, perBatch - 1);
		const ender = enders.shift();
		batches.push(ender ? [...batch, ender] : batch);
	}
	return batches;
}
