// The editor a unit fixture models when it mounts nothing: the built-ins, plus the plugin list a
// test hands `useFixturePlugins` (none by default), no link definitions, styled source. Every shape
// that carries the grammar or the reading gets it from here, so one call in a test's `beforeEach`
// sets what the harness, `parseFixture` and `fixtureReading` read with.
import type { RenderInlineOptions } from '#lib/core/inline-render.js';
import type { CstNode, Document } from '#lib/core/nodes.js';
import { parse, type ParseScope } from '#lib/core/parser.js';
import { type GrammarView } from '#lib/schema/block-openers.js';
import { defaultGrammarView, type EditorGrammar } from '#lib/schema/editor-grammar.js';
import { listGrammar } from '#lib/schema/own-syntax.js';
import { listedGrammar, listedPlugins, setListed } from '#lib/test/harness/fixture-list.js';
import type { PluginList } from '#lib/schema/plugin-unit.js';
import type { PluginActivation } from '#lib/schema/plugin-activation.js';
import type { Reading } from '#lib/schema/reading.js';
import type { NodeView } from '#lib/core/node-views.js';
import type { StoredAs } from '#lib/schema/stored-as.js';
import type { SplitStores } from '#lib/core/inline/live-edit/live-split.js';
import { storedAsIn } from '#lib/tree-operations/stored-as.js';
import { hidesDelimitersAtCaret, type PresentationMode } from '#lib/presentation-mode.js';

const current = (): EditorGrammar => listedGrammar() ?? defaultGrammarView;

/** Adds `plugins` to the list the fixture editor runs for the current test, read as an editor
 *  listing them would; the setup file's reset clears the list before the next test. */
export function useFixturePlugins(plugins: PluginList): EditorGrammar {
	const all = [...listedPlugins(), ...plugins.filter((p) => !listedPlugins().includes(p))];
	const { grammar } = listGrammar(all, ({ cause }) => {
		throw cause;
	});
	setListed({ plugins: all, grammar });
	return grammar;
}

/** The fixture editor's grammar, following the current test's list at each read. */
export const fixtureGrammar: EditorGrammar = {
	get setextHeading() {
		return current().setextHeading;
	},
	get activation() {
		return current().activation;
	},
	orderedOpeners: () => current().orderedOpeners(),
	interruptsParagraph: (lineText) => current().interruptsParagraph(lineText),
	completers: () => current().completers?.() ?? [],
	markedLines: () => current().markedLines(),
	colonTypes: () => current().colonTypes(),
	inlines: () => current().inlines?.() ?? new Map(),
	blockView: (kind) => current().blockView(kind),
	descriptor: (kind) => current().descriptor(kind),
	tryDescriptor: (kind) => current().tryDescriptor(kind)
};

/** The fixture editor's activation, following the current test's list at each read. */
export const fixtureActivation: PluginActivation = {
	isActive: (name) => current().activation.isActive(name),
	get generation() {
		return current().activation.generation;
	},
	get contributions() {
		return current().activation.contributions;
	}
};

/** `parse` with the fixture editor's grammar unless `options` names another. */
export function parseFixture(
	source: string,
	options: { grammar?: GrammarView; scope?: ParseScope } = {}
): Document {
	return parse(source, { ...options, grammar: options.grammar ?? fixtureGrammar });
}

/** Render options with the fixture grammar, plus the fixture's own. */
export function renderOptions(over: Partial<RenderInlineOptions> = {}): RenderInlineOptions {
	return { grammar: fixtureGrammar, ...over };
}

/**
 * The fixture reading with `over`'s fields, copied by property descriptor so a getter stays live,
 * and `mode` in place of its own when given. The delimiter check always follows the result's mode.
 */
export function fixtureReading(over: Partial<Reading> = {}, mode?: PresentationMode): Reading {
	const reading = {
		grammar: fixtureGrammar as GrammarView,
		resolver: undefined,
		resolverSignature: '',
		resolverEpoch: 0,
		mode: (): PresentationMode => 'source'
	} as Reading;
	const { hidesDelimitersAtCaret: _derived, ...fields } = Object.getOwnPropertyDescriptors(over);
	Object.defineProperties(reading, fields);
	if (mode !== undefined) reading.mode = () => mode;
	reading.hidesDelimitersAtCaret = () => hidesDelimitersAtCaret(reading.mode());
	return reading;
}

/** A document holding `node` alone at its top level, where a surface write at path `[0]` finds it. */
export function documentOf(node: NodeView): Document {
	return { kind: 'document', prefix: '', children: [node as CstNode], suffix: '' };
}

/** Where `node` keeps its bytes standing alone at a document's top level, in `reading`. */
export function topLevelStore(node: NodeView, reading: Reading = fixtureReading()): StoredAs {
	return storedAsIn({ owner: undefined, children: [node], lineEnding: '\n' }, 0, reading);
}

/** Where the two halves of `node` are kept when a split cuts it standing alone at the top level. */
export function topLevelSplit(node: NodeView, reading: Reading = fixtureReading()): SplitStores {
	const holder = { owner: undefined, children: [node], lineEnding: '\n' as const };
	return {
		first: storedAsIn(holder, 0, reading),
		second: storedAsIn(holder, 1, reading, node.kind)
	};
}
