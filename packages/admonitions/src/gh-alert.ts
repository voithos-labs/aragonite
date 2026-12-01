/**
 * The `> [!TYPE]` line and its box spelling, which the converters share; the alert type reads its
 * head line from the same five names. Where an alert starts and ends is the parser's answer, read
 * through `grammar([admonitions])` (`convert-document.ts`), so a fenced or nested one stays put.
 */
import {
	splitLines,
	type LineEnding,
	type ParsedLine
} from '@voithos-labs/aragonite/plugin/grammar';
import { escalatedRun } from '@voithos-labs/aragonite/plugin/grammar';
import { ADMONITION_KINDS } from './kinds';

const ALERT_NAMES = new Set<string>(ADMONITION_KINDS);

const CANONICAL_COLONS = 3;

/** Every `>` pattern here caps indent at CommonMark's 0 to 3 spaces: past that the line is
 *  indented code, and taking it would promote a literal `>` to a marker on rebuild. */
const MARKER = /^ {0,3}>[ \t]*\[!([A-Za-z]+)\][ \t]*$/;

const QUOTE_OPEN = /^ {0,3}>/;

/** The type as typed (`NOTE`, `Note`); the opener stores it verbatim so source casing
 *  survives a rebuild. */
export function matchAlertMarker(line: string): string | null {
	const typed = MARKER.exec(line)?.[1];
	return typed && ALERT_NAMES.has(typed.toLowerCase()) ? typed : null;
}

export function stripQuoteMarker(line: string): string {
	const m = /^ {0,3}>[ \t]?/.exec(line);
	return m ? line.slice(m[0].length) : line;
}

export interface AlertConversion {
	converted: string;
	changed: boolean;
}

/** Each emitted line keeps its own ending, else `ending`, so CRLF survives. The body goes through
 *  `boxed` too, since stripping a quote level exposes a nested `> [!TIP]`. */
function emitDirective(
	name: string,
	source: ParsedLine[],
	fallback: LineEnding,
	boxed: (text: string) => string
): string {
	const stripped = source
		.slice(1)
		.map((line) => stripQuoteMarker(line.text) + (line.lineEnding || fallback))
		.join('');
	const body = splitLines(boxed(stripped));
	// The fence runs longer than any colon run in the body, which would otherwise read as
	// this container's own closer once the output is written into the document.
	const colons = ':'.repeat(
		escalatedRun(body.map((line) => line.text).join('\n'), ':', CANONICAL_COLONS)
	);
	let out = `${colons}${name}${source[0].lineEnding || fallback}`;
	for (let i = 0; i < body.length; i++) out += body[i].text + (body[i].lineEnding || fallback);
	return out + colons + source[source.length - 1].lineEnding;
}

/** GitHub honors `[!TYPE]` only on the blockquote's first line; everything after,
 *  lazy-continuation lines and later literal markers alike, is body. */
export function convertAlertBlockquoteRaw(
	raw: string,
	ending: LineEnding,
	boxed: (text: string) => string
): string | null {
	const lines = splitLines(raw);
	if (lines.length === 0) return null;
	const typed = matchAlertMarker(lines[0].text);
	return typed ? emitDirective(typed.toLowerCase(), lines, ending, boxed) : null;
}

/** Whether `text` may hold an alert: a line scan, so one in a code fence counts too. A cheap check
 *  before `convertGithubAlerts`, whose `changed` is the answer. */
export function hasGithubAlert(text: string): boolean {
	const lines = splitLines(text);
	return lines.some(
		(line, i) => matchAlertMarker(line.text) !== null && startsBlockquote(lines, i)
	);
}

function startsBlockquote(lines: ParsedLine[], index: number): boolean {
	return index === 0 || !QUOTE_OPEN.test(lines[index - 1].text);
}
