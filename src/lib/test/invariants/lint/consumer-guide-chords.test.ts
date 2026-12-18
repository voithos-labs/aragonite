/**
 * The consumer guide's § Keyboard shortcuts and the shipped chords agree both ways: every row
 * resolves to the command it names, and every chord the editor or a bundled plugin binds or
 * handles has its own row. The reverse sweep matches a chord with the kind, keymap, plugin or
 * file that owns it, so a chord with two meanings needs a row for each.
 */
import { beforeEach, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AnyBlockKind } from '#lib/core/nodes.js';
import {
	GLOBAL_KEYMAP,
	kindKeymap,
	pluginGlobalBindings,
	resolveBinding,
	type CommandId
} from '#lib/schema/commands.js';
import { getAllRegisteredKinds } from '#lib/schema/block-kind-descriptor.js';
import { normalizeChord } from '#lib/schema/keybindings.js';
import { noPlugins, type PluginActivation } from '#lib/schema/plugin-activation.js';
import { createEditorContributions } from '#lib/schema/editor-contributions.js';
import { installPluginList } from '#lib/schema/plugin-unit.js';
import { installOwnSyntax } from '#lib/schema/own-syntax.js';
import { HARDCODED_CHORD_SITES } from './hardcoded-chord-sites';
import { admonitions } from '#packages/admonitions/src/index.js';
import { details } from '#packages/details/src/index.js';
import { emoji } from '#packages/emoji/src/index.js';
import { footnotes } from '#packages/footnotes/src/index.js';
import { latex } from '#packages/latex/src/index.js';
import { mermaid } from '#packages/mermaid/src/index.js';
import { parrot } from '#packages/parrot/src/index.js';
import { slashCommands } from '#packages/slash-commands/src/index.js';
import { toc } from '#packages/toc/src/index.js';
import { readSource } from './scan-source';
import { SOURCE, SOURCE_DIR } from './source-paths';
import { createPluginAsking } from '#lib/schema/plugin-asking.js';

// Every bundled plugin, read as one editor reads its list, so its chords and keymaps join the sweep;
// third-party chords stay out, since the gate only sees code this repo ships.
const contributions = createEditorContributions({
	asking: createPluginAsking(),
	editorFor: () => undefined,
	blocksAround: () => ({ blocks: [] }),
	controlsOf: () => undefined,
	blockOf: () => {
		throw new Error('no block is read here');
	},
	pastedReader: () => {
		throw new Error('no block is read here');
	},
	report: ({ cause }) => {
		throw cause;
	}
});
const VALUES = installPluginList(
	[admonitions, details, footnotes, slashCommands, parrot, latex, toc, emoji, mermaid],
	({ cause }) => {
		throw cause;
	}
);
contributions.read(VALUES);
const BUNDLED: PluginActivation = { isActive: noPlugins.isActive, contributions };
// The values' syntax lent to the page, as an editor running them lends it (the generic directive
// kinds a colon type brings included), so their keys join the sweep.
beforeEach(() => {
	installOwnSyntax(VALUES, ({ cause }) => {
		throw cause;
	});
});

// ── Doc parsing ─────────────────────────────────────────────────────────────
// Map the display key names the doc uses to the event key names the code sees.
const KEY_ALIASES: Record<string, string> = {
	'↑': 'ArrowUp',
	'↓': 'ArrowDown',
	'←': 'ArrowLeft',
	'→': 'ArrowRight',
	Esc: 'Escape'
};

function normalizeDocChord(raw: string): string {
	const parts = raw.split('+');
	const key = parts.pop() ?? '';
	return normalizeChord([...parts, KEY_ALIASES[key] ?? key].join('+'));
}

/** A digit range (`Mod+0`–`Mod+6`) names every chord between its ends, not just the two. */
function expandDigitRange(from: string, to: string): string[] {
	const shape = /^(.*?)(\d)$/;
	const start = shape.exec(from);
	const end = shape.exec(to);
	if (!start || !end || start[1] !== end[1]) return [from, to];
	const chords: string[] = [];
	for (let digit = Number(start[2]); digit <= Number(end[2]); digit++) {
		chords.push(`${start[1]}${digit}`);
	}
	return chords;
}

export interface DocRow {
	family: string;
	action: string;
	chords: string[];
}

/** The section's rows, family header carried down. Parenthetical prose is stripped so its backtick
 *  tokens aren't read as chords; an escaped pipe is table content, not a cell boundary. */
export function parseRows(section: string): DocRow[] {
	const rows: DocRow[] = [];
	let family: string | null = null;
	for (const line of section.split('\n')) {
		if (!line.trimStart().startsWith('|')) continue;
		const cells = line.split(/(?<!\\)\|/).map((cell) => cell.trim());
		const action = cells[1] ?? '';
		const chordCell = cells[2] ?? '';
		if (action === 'Action' || /^:?-+:?$/.test(action)) continue;
		if (chordCell === '' && action.startsWith('**')) {
			family = action.replaceAll('*', '').trim();
			continue;
		}
		if (chordCell === '' || family === null) continue;
		const tokens = (chordCell.replace(/\([^)]*\)/g, '').match(/`([^`]+)`/g) ?? []).map((token) =>
			normalizeDocChord(token.slice(1, -1))
		);
		const ranged = /`[^`]+`\s*[–-]\s*`[^`]+`/.test(chordCell)
			? expandDigitRange(tokens[0], tokens[1])
			: tokens;
		rows.push({ family, action, chords: [...new Set(ranged)] });
	}
	return rows;
}

function shortcutSection(): string {
	const guide = readFileSync(path.resolve('docs/guide/consumer-guide.md'), 'utf8');
	return guide.split('## Keyboard shortcuts')[1]?.split('\n## ')[0] ?? '';
}

// ── What each row targets ───────────────────────────────────────────────────

/** The command ids a row's chords must resolve to, and the kind holding the caret when they do;
 *  the kind matters because `Tab` is three different commands across three rows. */
const ROW_TARGETS: Record<string, { kind: AnyBlockKind; commands: CommandId[] }> = {
	'Bold (toggle strong)': { kind: 'paragraph', commands: ['format.toggleStrong'] },
	'Italic (toggle emphasis)': { kind: 'paragraph', commands: ['format.toggleEmphasis'] },
	Strikethrough: { kind: 'paragraph', commands: ['format.toggleStrikethrough'] },
	'Inline code': { kind: 'paragraph', commands: ['format.toggleCode'] },
	'Edit a link': { kind: 'paragraph', commands: ['link.openCard'] },
	'Cycle heading level': { kind: 'paragraph', commands: ['heading.cycle'] },
	'Split a block': { kind: 'paragraph', commands: ['block.split'] },
	'Hard line break': { kind: 'paragraph', commands: ['block.hardBreak'] },
	'Code line break, no indent': { kind: 'fencedCode', commands: ['code.softBreak'] },
	'Merge into the block before / after': {
		kind: 'paragraph',
		commands: ['block.mergePrev', 'block.mergeNext']
	},
	'Indent / outdent a list item': {
		kind: 'listItem',
		commands: ['list.indent', 'list.unindent']
	},
	'Check / uncheck a task item': { kind: 'listItem', commands: ['list.toggleTask'] },
	'Indent / dedent a code line': {
		kind: 'fencedCode',
		commands: ['code.indent', 'code.dedent']
	},
	// The typed closer the row's prose names is no chord, so only Enter resolves here.
	'Leave a code block': { kind: 'fencedCode', commands: ['code.newline'] },
	'Insert a tab in prose': { kind: 'paragraph', commands: ['block.insertTab'] },
	// Over a selection each block answers by its own binding; a list item's is the row's target.
	'Indent / outdent a selection': {
		kind: 'listItem',
		commands: ['list.indent', 'list.unindent']
	},
	Undo: { kind: 'paragraph', commands: ['history.undo'] },
	Redo: { kind: 'paragraph', commands: ['history.redo'] },
	'Move block up / down': { kind: 'paragraph', commands: ['block.moveUp', 'block.moveDown'] },
	'Move between cells': { kind: 'tableCell', commands: ['cell.tab', 'cell.shiftTab'] },
	'Next row (or add one)': { kind: 'tableCell', commands: ['cell.enter'] },
	'Line break in a cell': { kind: 'tableCell', commands: ['cell.lineBreak'] },
	'Insert row below / above': {
		kind: 'tableCell',
		commands: ['table.insertRowBelow', 'table.insertRowAbove']
	},
	'Insert column right / left': {
		kind: 'tableCell',
		commands: ['table.insertColumnRight', 'table.insertColumnLeft']
	},
	'Delete row': { kind: 'tableCell', commands: ['table.deleteRow'] },
	'Delete column': { kind: 'tableCell', commands: ['table.deleteColumn'] },
	'Move row up / down': {
		kind: 'tableCell',
		commands: ['table.moveRowUp', 'table.moveRowDown']
	},
	'Move column left / right': {
		kind: 'tableCell',
		commands: ['table.moveColumnLeft', 'table.moveColumnRight']
	},
	'Move the whole table up / down': {
		kind: 'tableCell',
		commands: ['block.moveUp', 'block.moveDown']
	},
	'Cycle column alignment': { kind: 'tableCell', commands: ['table.cycleAlignment'] },
	'Open the cell menu': { kind: 'tableCell', commands: ['cell.openMenu'] },
	// The header-row completion rides the paragraph's own Enter, which is why it is a row here.
	'Create a table': { kind: 'paragraph', commands: ['block.split'] },
	// A plugin-global chord resolves on any kind that binds nothing of its own.
	'Open the list at the caret': {
		kind: 'paragraph',
		commands: ['slash-commands/open' as CommandId]
	},
	'Cycle the admonition kind': {
		kind: 'admonitions/admonition' as AnyBlockKind,
		commands: ['admonitions/next-kind' as CommandId]
	},
	'Move from the title into the body': {
		kind: 'directiveOpenerLine' as AnyBlockKind,
		commands: ['chrome.descendToBody']
	},
	'Move from the summary into the body': {
		kind: 'details/details.title' as AnyBlockKind,
		commands: ['chrome.descendToBody']
	},
	"Open the diagram's focus view": {
		kind: 'mermaid/diagram' as AnyBlockKind,
		commands: ['mermaid/focus' as CommandId]
	}
};

/** The command each chord must run: one for them all, or one per chord in the row's order (so
 *  `Tab` / `Shift+Tab` names `Tab`'s first); null when the two cannot be paired. */
export function expectedCommands(
	chords: string[],
	commands: readonly string[]
): Record<string, string> | null {
	if (commands.length === 1) return Object.fromEntries(chords.map((chord) => [chord, commands[0]]));
	if (commands.length !== chords.length) return null;
	return Object.fromEntries(chords.map((chord, i) => [chord, commands[i]]));
}

const KEYMAP_FAMILIES = [
	'Editing',
	'Block reorder',
	'Tables',
	'Slash commands',
	'Admonitions',
	'Details'
];

// ── Dispatch sites outside the keymap ───────────────────────────────────────

// Each family names the files it reads and, per chord, the tokens that chord must show in their
// comment-stripped source; a keydown claim in one of those files is documented by the family.
interface TokenFamily {
	files: string[];
	tokens: Record<string, string[]>;
}

const IMAGE_RESIZE = "e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')";

const TOKEN_FAMILIES: Record<string, TokenFamily> = {
	// The reserved Ctrl+F / Ctrl+H pair single-sources from schema/commands.ts.
	'Find / replace': {
		files: [SOURCE.editorRootKeydown, SOURCE.searchBar, SOURCE.commands],
		tokens: {
			'Mod+F': ["'Mod+F'"],
			'Mod+H': ["'Mod+H'"],
			Escape: ["'Escape'"],
			Enter: ["'Enter'"],
			'Shift+Enter': ["'Enter'", 'shiftKey']
		}
	},
	// One token from the whole-block branch and one from the widget branch, so deleting either
	// dispatch fails the row it documents.
	Clipboard: {
		files: [SOURCE.containerBlockComponent, SOURCE.textClipboard],
		tokens: {
			'Mod+C': ["chord === 'Mod+C'", 'copyRange(widget.inline)'],
			'Mod+X': ["chord === 'Mod+X'", "replaceSelectedWidget(deps, inline, ''"]
		}
	},
	Images: {
		files: [SOURCE.imageWidgetEditing],
		tokens: { 'Shift+ArrowLeft': [IMAGE_RESIZE], 'Shift+ArrowRight': [IMAGE_RESIZE] }
	},
	'Mermaid diagrams': {
		files: [SOURCE.mermaidBlock],
		tokens: { 'Mod+Enter': ["e.key === 'Enter' && (e.ctrlKey || e.metaKey)", 'commitEdit(true)'] }
	}
};

const TOKEN_RESOLVERS = Object.fromEntries(
	Object.entries(TOKEN_FAMILIES).map(([family, { files, tokens }]) => [
		family,
		{ source: files.map((file) => readSource(file).code).join('\n'), tokens }
	])
);

export function tokensResolve(family: string, chord: string): boolean {
	const resolver = TOKEN_RESOLVERS[family];
	const tokens = resolver?.tokens[chord];
	return tokens !== undefined && tokens.every((token) => resolver.source.includes(token));
}

// ── What the code claims ────────────────────────────────────────────────────

/** A chord and its owner (a kind's keymap, `global`, a bundled plugin, or a `src/lib` file). One
 *  chord means different things to different owners, so the sweep never matches a bare chord. */
type ClaimKey = `${string} @ ${string}`;

const claimKey = (chord: string, owner: string): ClaimKey => `${chord} @ ${owner}`;

interface BoundClaim {
	chord: string;
	owner: string;
	/** Set when a block kind's keymap binds the chord, so a row for another kind cannot document it. */
	ownerKind?: AnyBlockKind;
	command: string;
}

function boundClaims(): BoundClaim[] {
	const kindClaims = getAllRegisteredKinds().flatMap((kind) =>
		kindKeymap(kind).map(({ chord, command }) => ({
			chord,
			owner: kind,
			ownerKind: kind,
			command
		}))
	);
	const globalClaims = GLOBAL_KEYMAP.map(({ chord, command }) => ({
		chord,
		owner: 'global',
		command
	}));
	const pluginClaims = pluginGlobalBindings(BUNDLED).map(({ chord, command, plugin }) => ({
		chord: normalizeChord(chord),
		owner: plugin ?? 'global',
		command
	}));
	return [...kindClaims, ...globalClaims, ...pluginClaims];
}

const hardcodedClaims = HARDCODED_CHORD_SITES.flatMap((site) =>
	(site.takes ?? []).map((chord) => claimKey(chord, site.file))
);

/** Whether some row lists the claim's chord for its command: the row's chord cell and its target
 *  must agree. */
export function rowsDocument(docRows: DocRow[], claim: BoundClaim): boolean {
	return docRows.some((row) => {
		const target = ROW_TARGETS[row.action];
		return (
			target !== undefined &&
			row.chords.includes(claim.chord) &&
			(target.commands as string[]).includes(claim.command) &&
			rowCoversKind(target.kind, claim.ownerKind)
		);
	});
}

/** A paragraph row documents a default every text block shares, so it covers any kind binding the
 *  same command; any other row covers only its own kind. A global claim has no kind to match. */
function rowCoversKind(rowKind: AnyBlockKind, ownerKind: AnyBlockKind | undefined): boolean {
	return ownerKind === undefined || rowKind === ownerKind || rowKind === 'paragraph';
}

/**
 * The row of a token family that documents a keydown claim: one listing its chord, in a family
 * that reads the claiming file. Such a claim needs no hand-written entry.
 */
export function familyRowFor(docRows: DocRow[], key: ClaimKey): string | null {
	const [chord, owner] = key.split(' @ ');
	// A file owner is named as the chord manifest names it: from the library root, or a plugin's
	// from the repo root.
	const file = owner.startsWith(SOURCE_DIR.plugins) ? owner : `${SOURCE_DIR.library}${owner}`;
	const row = docRows.find(
		(candidate) =>
			TOKEN_FAMILIES[candidate.family]?.files.includes(file) && candidate.chords.includes(chord)
	);
	return row?.action ?? null;
}

/**
 * A keydown claim's row in a keymap family, the command the claiming branch runs, and the kind
 * holding the caret when it runs. The row must serve that kind, as a bound claim's must.
 */
interface ClaimRow {
	row: string;
	command: CommandId;
	kind: AnyBlockKind;
}

/**
 * The row documenting a keydown claim whose row sits in a keymap family, where no file list can
 * derive it. A claim a token family already rows must not appear here.
 */
const CLAIM_ROWS: Record<ClaimKey, ClaimRow> = {};

/** Why `entry` does not document the keydown claim `key`, or null when it does. */
export function claimRowProblem(docRows: DocRow[], key: ClaimKey, entry: ClaimRow): string | null {
	const chord = key.split(' @ ')[0];
	const row = docRows.find((candidate) => candidate.action === entry.row);
	if (!row) return `no row "${entry.row}" in the guide`;
	if (!KEYMAP_FAMILIES.includes(row.family)) {
		return `"${entry.row}" is a token family row, which rows it itself`;
	}
	if (!row.chords.includes(chord)) return `the row "${entry.row}" does not list ${chord}`;
	const target = ROW_TARGETS[entry.row];
	if (!rowCoversKind(target.kind, entry.kind)) {
		return `the row "${entry.row}" is for ${target.kind}, not the ${entry.kind} that claims ${chord}`;
	}
	if (!target.commands.includes(entry.command)) {
		return `the row "${entry.row}" documents ${target.commands.join(', ')}, not ${entry.command}`;
	}
	const resolved = resolveBinding(chord, entry.kind, undefined, BUNDLED)?.command;
	if (resolved !== entry.command) {
		return `${chord} runs ${resolved} on ${entry.kind}, not ${entry.command}`;
	}
	return null;
}

const SELECTION_PREAMBLE = 'selection: the section preamble names it and says it is unlisted';
const FOCUS_TRAP = 'the backward step of an open popup focus trap, which a bare Tab mirrors';
const CARET_MOTION =
	"caret motion: the section preamble names it, the browser's move kept off a marker";
const SHIFT_ARROWS = ['Shift+ArrowUp', 'Shift+ArrowDown', 'Shift+ArrowLeft', 'Shift+ArrowRight'];

const unlisted = (chords: string[], owner: string, reason: string) =>
	Object.fromEntries(chords.map((chord) => [claimKey(chord, owner), reason]));

/**
 * Claims the table has no row for, each with the guide's own reason. A stale entry is a failure of
 * its own, so a claim that goes away, or gains a row, shows up.
 */
const UNLISTED_BY_DESIGN: Record<ClaimKey, string> = {
	...unlisted(
		['Backspace', 'Delete'],
		'fencedCode',
		'at a fence edge, Backspace and Delete step the caret out of the block instead of merging, which the merge row does not promise'
	),
	...unlisted(['Shift+Tab'], 'components/link-card/LinkCard.svelte', FOCUS_TRAP),
	...unlisted(['Shift+Tab'], 'components/blocks/table/TableActionMenu.svelte', FOCUS_TRAP),
	...unlisted(
		['Mod+ArrowUp', 'Mod+ArrowDown'],
		'components/blocks/table/cell-keydown-plan.ts',
		'arrow navigation between cells, which § Rebinding chords says sits outside the keymap'
	),
	...unlisted(
		['Mod+A', 'Mod+Shift+Home', 'Mod+Shift+End', 'Shift+PageUp', 'Shift+PageDown'],
		'schema/keybindings.ts',
		SELECTION_PREAMBLE
	),
	...unlisted(SHIFT_ARROWS, 'selection/cross-block/keydown.ts', SELECTION_PREAMBLE),
	...unlisted(SHIFT_ARROWS, 'selection/shared-keydown.ts', SELECTION_PREAMBLE),
	...unlisted(['Shift+Home', 'Mod+Home', 'Mod+End'], 'schema/keybindings.ts', CARET_MOTION),
	...unlisted(
		['Shift+ArrowUp', 'Shift+ArrowDown'],
		'components/blocks/table/TableCellBlock.svelte',
		SELECTION_PREAMBLE
	),
	...unlisted(
		['Shift+ArrowLeft', 'Shift+ArrowRight'],
		'components/blocks/text/widget-interaction.ts',
		SELECTION_PREAMBLE
	)
};

// ── The gate ────────────────────────────────────────────────────────────────

const rows = parseRows(shortcutSection());
// A token family can hold a keymap row too (Mermaid's `Mod+M`); its ROW_TARGETS entry routes it.
const keymapRows = rows.filter(
	(row) => KEYMAP_FAMILIES.includes(row.family) || row.action in ROW_TARGETS
);

describe('consumer-guide § Keyboard shortcuts → code', () => {
	it.each(keymapRows)('$family — $action resolves to the command it names', (row) => {
		const target = ROW_TARGETS[row.action];
		expect(target, `no ROW_TARGETS entry for "${row.action}"`).toBeDefined();
		const expected = expectedCommands(row.chords, target.commands);
		expect(
			expected,
			`"${row.action}" lists ${row.chords.length} chords for ${target.commands.length} commands: give one command, or one per chord in the row's order`
		).not.toBeNull();
		const resolved = Object.fromEntries(
			row.chords.map((chord) => [
				chord,
				resolveBinding(chord, target.kind, undefined, BUNDLED)?.command ?? null
			])
		);
		expect(
			resolved,
			`on ${target.kind} these chords run something else than the row claims: ${row.chords.join(', ')}`
		).toEqual(expected);
	});

	it.each(rows.filter((row) => row.family in TOKEN_RESOLVERS && !(row.action in ROW_TARGETS)))(
		'$family — $action reaches its dispatch site',
		(row) => {
			const unresolved = row.chords.filter((chord) => !tokensResolve(row.family, chord));
			expect(unresolved, `no dispatch for: ${unresolved.join(', ')}`).toEqual([]);
		}
	);

	it('holds a target for every keymap row and no target for a row that went away', () => {
		expect(Object.keys(ROW_TARGETS).sort()).toEqual(keymapRows.map((row) => row.action).sort());
	});
});

describe('code → consumer-guide § Keyboard shortcuts', () => {
	it('every chord a keymap binds, built-in or bundled, has a row for the command it runs', () => {
		const undocumented = boundClaims()
			.filter(({ chord, owner }) => !(claimKey(chord, owner) in UNLISTED_BY_DESIGN))
			.filter((claim) => !rowsDocument(rows, claim))
			.map(({ chord, owner, command }) => `${claimKey(chord, owner)} (${command})`);
		expect(
			undocumented,
			`bound but undocumented: give each a row whose ROW_TARGETS entry names the command: ${undocumented.join(', ')}`
		).toEqual([]);
	});

	it('every chord a keydown branch claims has a row that documents it, or a reason', () => {
		const missing = hardcodedClaims.filter(
			(key) =>
				familyRowFor(rows, key) === null && !(key in CLAIM_ROWS) && !(key in UNLISTED_BY_DESIGN)
		);
		expect(
			missing,
			`claimed but unaccounted for: list the file under its row's TOKEN_FAMILIES entry, add a CLAIM_ROWS entry naming a keymap row, or an UNLISTED_BY_DESIGN entry saying where the guide covers it: ${missing.join(', ')}`
		).toEqual([]);
	});

	it.each(Object.entries(CLAIM_ROWS))('%s is documented by the row it names', (key, entry) => {
		expect(claimRowProblem(rows, key as ClaimKey, entry)).toBeNull();
	});

	it('holds no entry for a claim that went away or is documented twice', () => {
		const bound = boundClaims();
		const live = new Set<string>([
			...hardcodedClaims,
			...bound.map(({ chord, owner }) => claimKey(chord, owner))
		]);
		const entries = [...Object.keys(CLAIM_ROWS), ...Object.keys(UNLISTED_BY_DESIGN)] as ClaimKey[];
		const stale = entries.filter((key) => !live.has(key));
		const twice = Object.keys(UNLISTED_BY_DESIGN).filter((key) => key in CLAIM_ROWS);
		const familyRowed = entries.filter((key) => familyRowFor(rows, key) !== null);
		const alreadyRowed = bound
			.filter(({ chord, owner }) => claimKey(chord, owner) in UNLISTED_BY_DESIGN)
			.filter((claim) => rowsDocument(rows, claim))
			.map(({ chord, owner }) => claimKey(chord, owner));
		expect(
			[...stale, ...twice, ...familyRowed, ...alreadyRowed],
			'drop these entries: the claim is gone, or a row already documents it'
		).toEqual([]);
	});
});

// ── Non-vacuity self-tests ───────────────────────────────────────────────────
// A parser that finds no rows, or a resolver that says yes to everything, lets every assertion
// above pass on nothing.

describe('consumer-guide chord coherence: self-tests', () => {
	it('parses every family, and the rows a naive cell split loses', () => {
		expect([...new Set(rows.map((row) => row.family))].sort()).toEqual(
			[
				'Admonitions',
				'Block reorder',
				'Clipboard',
				'Details',
				'Editing',
				'Find / replace',
				'Images',
				'Mermaid diagrams',
				'Slash commands',
				'Tables'
			].sort()
		);
		expect(rows.length).toBeGreaterThan(25);
		// Its chord cell spells a header row out, escaped pipes and all.
		expect(rows.find((row) => row.action === 'Create a table')?.chords).toEqual(['Enter']);
	});

	it('expands a digit range instead of reading only its ends', () => {
		expect(rows.find((row) => row.action === 'Cycle heading level')?.chords).toEqual([
			'Mod+0',
			'Mod+1',
			'Mod+2',
			'Mod+3',
			'Mod+4',
			'Mod+5',
			'Mod+6'
		]);
		expect(expandDigitRange('Mod+B', 'Mod+E')).toEqual(['Mod+B', 'Mod+E']);
	});

	it('normalizes the doc display names the code never sees', () => {
		expect(normalizeDocChord('Alt+↑')).toBe('Alt+ArrowUp');
		expect(normalizeDocChord('Esc')).toBe('Escape');
		expect(normalizeDocChord('Mod+Shift+A')).toBe('Mod+Shift+A');
	});

	it('reads a kind-scoped binding, so one chord is three commands across three rows', () => {
		expect(resolveBinding('Tab', 'listItem', undefined, noPlugins)?.command).toBe('list.indent');
		expect(resolveBinding('Tab', 'fencedCode', undefined, noPlugins)?.command).toBe('code.indent');
		expect(resolveBinding('Tab', 'paragraph', undefined, noPlugins)?.command).toBe(
			'block.insertTab'
		);
		expect(resolveBinding('Mod+Q', 'paragraph', undefined, noPlugins)).toBeNull();
	});

	it('finds a non-empty claim set on both code axes', () => {
		expect(boundClaims().length).toBeGreaterThan(100);
		expect(hardcodedClaims.length).toBeGreaterThan(10);
	});

	// Miss-analysis: the sweep read kind keymaps alone, and no case put a chord anywhere else.
	it('sweeps the global keymap, bundled plugin globals and bundled plugin kinds', () => {
		const keys = boundClaims().map(({ chord, owner }) => claimKey(chord, owner));
		expect(keys).toContain('Mod+Z @ global');
		expect(keys).toContain('Mod+/ @ slash-commands');
		expect(keys).toContain('Mod+M @ mermaid/diagram');
	});

	// Miss-analysis: a file-owned exemption was checked against the claim list, never the rows.
	it('rows a keydown claim through the token family that reads its file, and only that one', () => {
		expect(familyRowFor(rows, 'Mod+Enter @ packages/mermaid/src/MermaidBlock.svelte')).toBe(
			'Finish editing a diagram'
		);
		expect(familyRowFor(rows, 'Mod+Enter @ components/blocks/table/TableBlock.svelte')).toBeNull();
		expect(familyRowFor(rows, 'Shift+Tab @ components/link-card/LinkCard.svelte')).toBeNull();
	});

	// Miss-analysis: chords were keyed by string alone, and no case held one chord with two meanings.
	it('matches a bound chord to the row for its command, not to any row sharing the chord', () => {
		const tablesOnly = rows.filter((row) => row.action === 'Insert row below / above');
		const insertRow = { chord: 'Mod+Enter', owner: 'tableCell', ownerKind: 'tableCell' as const };
		const toggleTask = { chord: 'Mod+Enter', owner: 'listItem', ownerKind: 'listItem' as const };
		expect(rowsDocument(tablesOnly, { ...insertRow, command: 'table.insertRowBelow' })).toBe(true);
		expect(rowsDocument(tablesOnly, { ...toggleTask, command: 'list.toggleTask' })).toBe(false);
		expect(rowsDocument(rows, { ...toggleTask, command: 'list.toggleTask' })).toBe(true);
	});

	// Miss-analysis: claims were keyed by chord and command alone; no case had two kinds share one.
	it('matches a bound claim to a row for its own kind, not a sibling kind running the same command', () => {
		const summary = 'details/details.title' as AnyBlockKind;
		const summaryEnter = {
			chord: 'Enter',
			owner: summary,
			ownerKind: summary,
			command: 'chrome.descendToBody'
		};
		expect(rowsDocument(rows, summaryEnter)).toBe(true);
		expect(
			rowsDocument(
				rows.filter((row) => row.family !== 'Details'),
				summaryEnter
			)
		).toBe(false);
	});

	// Miss-analysis: a hand-written entry was checked against its own row, never the row's kind.
	it('refuses a hand-written entry whose row serves another kind than the claiming surface', () => {
		const key: ClaimKey = 'Shift+Tab @ components/blocks/table/cell-keydown-plan.ts';
		const listRow = {
			row: 'Indent / outdent a list item',
			command: 'list.unindent' as const,
			kind: 'tableCell' as const
		};
		expect(claimRowProblem(rows, key, listRow)).toBe(
			'the row "Indent / outdent a list item" is for listItem, not the tableCell that claims Shift+Tab'
		);
		const cellRow = {
			row: 'Move between cells',
			command: 'cell.shiftTab' as const,
			kind: 'tableCell' as const
		};
		expect(claimRowProblem(rows, key, cellRow)).toBeNull();
	});

	// Miss-analysis: chords and commands were compared as two sorted sets, so a row whose two
	// commands were swapped still matched.
	it("pairs a row's chords with its commands by position, so a swapped pair does not match", () => {
		const row = rows.find((candidate) => candidate.action === 'Move between cells');
		expect(row?.chords).toEqual(['Tab', 'Shift+Tab']);
		const resolved = Object.fromEntries(
			row!.chords.map((chord) => [
				chord,
				resolveBinding(chord, 'tableCell', undefined, BUNDLED)?.command
			])
		);
		expect(resolved).toEqual(expectedCommands(row!.chords, ['cell.tab', 'cell.shiftTab']));
		expect(resolved).not.toEqual(expectedCommands(row!.chords, ['cell.shiftTab', 'cell.tab']));
		expect(expectedCommands(['Mod+Y', 'Mod+Shift+Z'], ['history.redo'])).toEqual({
			'Mod+Y': 'history.redo',
			'Mod+Shift+Z': 'history.redo'
		});
		expect(expectedCommands(['A', 'B', 'C'], ['one', 'two'])).toBeNull();
	});

	it('rejects a chord that is dispatched nowhere', () => {
		expect(tokensResolve('Find / replace', 'Mod+Q')).toBe(false);
		expect(tokensResolve('Clipboard', 'Mod+Q')).toBe(false);
		expect(tokensResolve('Editing', 'Mod+B')).toBe(false);
	});
});
