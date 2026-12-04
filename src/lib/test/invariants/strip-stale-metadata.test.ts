// Miss-analysis: the strip stale-raw check compared only the children's bytes with the reparse, so
// a container whose bytes changed under it kept its old metadata through every dev build.
import { describe, it, expect } from 'vitest';
import { parse } from '#lib';
import { checkStaleRaw } from '#lib/invariants/node-shape.js';
import { defaultGrammarView } from '#lib/schema/editor-grammar.js';

describe('the strip stale-raw check compares metadata with the reparse', () => {
	it('fires on an item nested below, whose checkbox its bytes no longer hold', () => {
		const node = parse('> - [ ] a\n').children[0];
		const item = node.children![0].children![0];
		item.metadata = { marker: '- ', taskItem: true, taskChecked: true, taskMarker: '[ ] ' };

		expect(checkStaleRaw(node, defaultGrammarView)?.message).toContain(
			'listItem.taskChecked: live true != reparsed false'
		);
	});

	it('stays silent on a freshly parsed quote', () => {
		expect(checkStaleRaw(parse('> > - a\n').children[0], defaultGrammarView)).toBeNull();
	});
});
