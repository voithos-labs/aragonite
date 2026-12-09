/**
 * What a plugin list adds to an editor's grammar: the block types and inline constructs its plugins
 * contribute, and those of the core values their types read through, held all of them or none, and,
 * with no editor mounted, the grammar that reads them.
 * An editor, `grammar(plugins)` and `check(plugin)` install a list's own syntax here, so all three
 * read one text alike.
 */
import type { AnyInlineKind } from '../core/nodes';
import type { NodeView } from '../core/node-views';
import { installBlockTypes, makingOf, type InstalledBlock } from './block-type';
import { installInlines, type InstalledInline } from './inline-type';
import { createEditorContributions, type EditorContributions } from './editor-contributions';
import { createEditorActivation } from './plugin-activation';
import { createEditorGrammar, type EditorGrammar, type SyntaxOptions } from './editor-grammar';
import {
	installPluginList,
	type Contribution,
	type Editor,
	type InstalledPlugin,
	type PluginError,
	type PluginList
} from './plugin-unit';
import type { Block } from './doc-view';
import { createPluginAsking, type PluginAsking } from './plugin-asking';

/** A list's own block types and inline constructs, held until `release`. */
export interface OwnSyntax {
	readonly blocks: readonly InstalledBlock[];
	readonly inlines: ReadonlyMap<AnyInlineKind, InstalledInline>;
	release(): void;
}

/** A core value's readings, which keep their core kind names and sit behind every listed type's
 *  (the generic directive tiers). */
export interface FallbackSyntax {
	readonly blocks: readonly InstalledBlock[];
	readonly inlines: readonly InstalledInline[];
}

/** Where a core value's contribution carries its {@link FallbackSyntax}. */
export const FALLBACK_SYNTAX = Symbol('Contribution.fallbackSyntax');

/** Holds the block types and inline constructs `units` contribute, and those of the companions
 *  their types read through: all of them, or none where holding one throws. */
export function installOwnSyntax(
	units: readonly InstalledPlugin[],
	report: (error: PluginError) => void
): OwnSyntax {
	const held: (() => void)[] = [];
	const release = () => held.splice(0).forEach((give) => give());
	try {
		const all = [...units, ...companionsOf(units, report)];
		const blocks = installBlockTypes(all, report, held);
		const inlines = installInlines(all, report, held);
		const fallback = all.flatMap((unit) => fallbackOf(unit.contribution) ?? []);
		if (fallback.length === 0) return { blocks, inlines, release };
		return {
			blocks: [...blocks, ...fallback.flatMap((syntax) => syntax.blocks)],
			inlines: new Map([
				...inlines,
				...fallback.flatMap((syntax) => syntax.inlines.map((i) => [i.kind, i] as const))
			]),
			release
		};
	} catch (error) {
		release();
		throw error;
	}
}

/** The companions `units`' block types name that the list lacks, each installed once. */
function companionsOf(
	units: readonly InstalledPlugin[],
	report: (error: PluginError) => void
): InstalledPlugin[] {
	const missing = new Map<string, PluginList[number]>();
	for (const { contribution } of units) {
		for (const type of contribution.blocks ?? []) {
			for (const companion of makingOf(type)?.companions ?? []) {
				if (!units.some((unit) => unit.name === companion.name)) {
					missing.set(companion.name, companion);
				}
			}
		}
	}
	return missing.size ? installPluginList([...missing.values()], report) : [];
}

const fallbackOf = (contribution: Contribution): FallbackSyntax | undefined =>
	(contribution as { [FALLBACK_SYNTAX]?: FallbackSyntax })[FALLBACK_SYNTAX];

// What a contribution adds that the editor reads as it draws or acts, never as it reads the text.
const READ_LIVE = new Set<string>([
	'setup',
	'commands',
	'inserts',
	'menus',
	'selectionActions',
	'blockRewrites',
	'pasteRewrites',
	'paint',
	'paintContainer',
	'paintDepends'
]);

/** Whether two plugin lists read a text alike: the same plugins, in order, add the same block
 *  types, inlines and every other field a reading takes, so a `use` between them reads nothing. */
export function readsAlike(a: readonly InstalledPlugin[], b: readonly InstalledPlugin[]): boolean {
	const was = a.filter(readsText);
	const now = b.filter(readsText);
	return (
		was.length === now.length &&
		was.every(
			(unit, i) => unit.name === now[i].name && sameReading(unit.contribution, now[i].contribution)
		)
	);
}

function readsText({ contribution }: InstalledPlugin): boolean {
	return readingKeys(contribution).length > 0 || fallbackOf(contribution) !== undefined;
}

function readingKeys(contribution: Contribution): string[] {
	return Object.keys(contribution).filter(
		(key) => !READ_LIVE.has(key) && contribution[key as keyof Contribution] !== undefined
	);
}

// Arrays by their items: a plugin called again lists the same types in a new array.
function sameReading(a: Contribution, b: Contribution): boolean {
	if (fallbackOf(a) !== fallbackOf(b)) return false;
	const keys = new Set([...readingKeys(a), ...readingKeys(b)]);
	return [...keys].every((key) => {
		const x: unknown = a[key as keyof Contribution];
		const y: unknown = b[key as keyof Contribution];
		if (!Array.isArray(x) || !Array.isArray(y)) return x === y;
		return x.length === y.length && x.every((item, i) => item === y[i]);
	});
}

/** A plugin list installed as an editor installs it, with no editor mounted. */
export interface ListGrammar extends OwnSyntax {
	/** The plugins an editor keeps, in list order. */
	readonly units: readonly InstalledPlugin[];
	readonly grammar: EditorGrammar;
	readonly contributions: EditorContributions;
}

export function listGrammar(
	plugins: PluginList,
	report: (error: PluginError) => void,
	options: {
		syntax?: SyntaxOptions;
		/** The editor a plugin's command meets; with none, no command runs. */
		editorFor?: (plugin: string) => Editor | undefined;
		blockOf?: (node: NodeView, path: readonly number[]) => Block;
		pastedReader?: EditorContributions['pastedReader'];
		/** What refuses writes while a plugin answers; its own where nothing writes. */
		asking?: PluginAsking;
	} = {}
): ListGrammar {
	const contributions = createEditorContributions({
		editorFor: options.editorFor ?? (() => undefined),
		report,
		// With no editor there's no caret to find a block at.
		blocksAround: () => ({ blocks: [] }),
		blockOf: options.blockOf ?? noEditor,
		controlsOf: () => undefined,
		asking: options.asking ?? createPluginAsking(),
		pastedReader: options.pastedReader ?? (() => ({ doc: noEditor, blockOf: noEditor }))
	});
	const units = contributions.read(installPluginList(plugins, report));
	const own = installOwnSyntax(units, report);
	const grammar = createEditorGrammar({
		plugins: createEditorActivation(
			units.map((unit) => unit.name),
			contributions
		),
		syntax: options.syntax,
		blocks: () => own.blocks,
		inlines: () => own.inlines
	});
	return { ...own, units, grammar, contributions };
}

function noEditor(): never {
	throw new Error('aragonite: a plugin list read with no editor has no block to hand a command');
}
