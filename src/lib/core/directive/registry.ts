/**
 * How an editor reads a `:::name` container: as one of its own colon types when its grammar holds
 * the name, else as the lossless generic directive. Every reader of a container name passes here
 * (G4.396).
 */

import type { DirectiveFence } from './grammar';
import {
	setPluginMetadata,
	type AnyBlockKind,
	type PluginBlockKind,
	type PluginInlineKind,
	type CstNode,
	type Document
} from '../nodes';
import type { GrammarView } from '../../schema/block-openers';
import { tryGetBlockKindDescriptor } from '../../schema/block-kind-descriptor';
import { DIRECTIVE_CONTAINER } from './container-shape';

export interface ParsedDirective {
	fence: DirectiveFence;
	body?: Document;
	leadingTrivia: string;
	/** The exact consumed slice (opener + body + closer). The grammar puts the opener line in front
	 *  of the children the node holds. */
	raw: string;
	/** Opener line ending, so a rebuild keeps CRLF fence lines. */
	lineEnding: string;
}

/** Whether `kind` is a `:::` container, whose first child the grammar makes its opener line. */
export function isDirectiveContainerKind(kind: AnyBlockKind | PluginInlineKind): boolean {
	return kind === DIRECTIVE_CONTAINER || isColonType(kind);
}

/** The node builder for `name` when the editor's grammar holds it as a colon type; undefined
 *  reads the fence as the generic directive. */
export function resolveDirective(
	name: string,
	grammar: GrammarView
): ((parsed: ParsedDirective) => CstNode) | undefined {
	const own = grammar.colonTypes().get(name);
	return own && colonNode(own as PluginBlockKind);
}

/** Whether a container name the editor's grammar holds starts with `prefix`, the name itself counting. */
export function startsContainerName(prefix: string, grammar: GrammarView): boolean {
	for (const own of grammar.colonTypes().keys()) if (own.startsWith(prefix)) return true;
	return false;
}

// Read from the descriptor, which is page-wide by qualified name, so no editor is needed.
const isColonType = (kind: AnyBlockKind | PluginInlineKind): boolean =>
	tryGetBlockKindDescriptor(kind as AnyBlockKind)?.lines?.shape === 'colon';

/** A colon type's node, its name the data: the grammar puts the opener line in front. */
function colonNode(kind: PluginBlockKind) {
	return (parsed: ParsedDirective): CstNode => {
		const node: CstNode = {
			kind,
			leadingTrivia: parsed.leadingTrivia,
			raw: parsed.raw,
			innerPrefix: parsed.body?.prefix ?? '',
			children: parsed.body?.children ?? [],
			innerSuffix: parsed.body?.suffix ?? ''
		};
		setPluginMetadata(node, { name: parsed.fence.name });
		return node;
	};
}

/**
 * What "does this kind have a recognizer" must ask: a directive kind owns no opener of its own,
 * so checking the opener registry alone reads every directive kind as unrecognizable.
 */
export function isDirectiveKind(kind: AnyBlockKind | PluginInlineKind): boolean {
	return isColonType(kind);
}
