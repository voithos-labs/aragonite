/**
 * How a line of a write's changes pairs with the line it was: a kind whose edits rewrite part of
 * the lines beside them (a list's numbers) keys its lines without that part, so a line rewritten
 * only there pairs with its old self and its other bytes count as unchanged.
 */
import type { AnyBlockKind } from '../core/nodes';

/** A built-in kind's key, set by the bootstrap that knows which part of its lines its edits rewrite. */
export function setBuiltInLineKey(kind: AnyBlockKind, key: (line: string) => string): void {
	keys.set(kind, key);
}

/** `line` with every registered kind's rewritten part masked. */
export function lineKey(line: string): string {
	for (const key of keys.values()) line = key(line);
	return line;
}

const keys = new Map<AnyBlockKind, (line: string) => string>();
