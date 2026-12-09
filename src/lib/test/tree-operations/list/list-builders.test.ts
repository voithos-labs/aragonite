import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import { assembleListHalf, buildListItem } from '#lib/tree-operations/list/list-builders.js';
import { fixtureGrammar } from '#lib/test/harness/fixture-grammar.js';
import type { CstNode, ListItemMetadata } from '#lib/core/nodes.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';

/** A copy of the list's first item's metadata, so each item built from it owns its own. */
const itemOf = (list: CstNode) => ({ ...(list.children![0].metadata as ListItemMetadata) });

describe('list-builders', () => {
	it('assembleListHalf renumbers ordered halves starting at the given number', () => {
		const tplList = parse('1. a\n2. b\n').children[0];
		const items = [
			buildListItem(
				itemOf(tplList),
				[{ kind: 'paragraph', leadingTrivia: '', raw: 'x\n' }],
				fixtureGrammar
			),
			buildListItem(
				itemOf(tplList),
				[{ kind: 'paragraph', leadingTrivia: '', raw: 'y\n' }],
				fixtureGrammar
			)
		];
		const half = assembleListHalf(tplList, items, { start: 5, step: 1 }, defaultGrammarView);
		expect(half.children![0].metadata).toMatchObject({ marker: '5. ' });
		expect(half.children![1].metadata).toMatchObject({ marker: '6. ' });
	});

	it('assembleListHalf leaves marker untouched on unordered template even when the start is not 1', () => {
		const tplList = parse('- a\n- b\n').children[0];
		const items = [
			buildListItem(
				itemOf(tplList),
				[{ kind: 'paragraph', leadingTrivia: '', raw: 'x\n' }],
				fixtureGrammar
			),
			buildListItem(
				itemOf(tplList),
				[{ kind: 'paragraph', leadingTrivia: '', raw: 'y\n' }],
				fixtureGrammar
			)
		];
		const half = assembleListHalf(tplList, items, { start: 7, step: 1 }, defaultGrammarView);
		expect(half.children![0].metadata).toMatchObject({ marker: '- ' });
		expect(half.children![1].metadata).toMatchObject({ marker: '- ' });
	});
});
