/**
 * Type pins for the read-only view types plugin code reads the document through, so it cannot
 * write bytes through a node an undo entry shares (G1.9). The `@ts-expect-error` directives are the
 * assertions: `npm run check` fails if a byte write starts compiling through a read-only type,
 * or if an implementation widens its view parameter back to the mutable one.
 */
import { describe, it, expect } from 'vitest';
import { parse } from '#lib/core/parser.js';
import type { CstNode, Document } from '#lib/core/nodes.js';
import type { DocumentView } from '#lib/core/node-views.js';
import type { BlockKindDescriptor } from '#lib/schema/block-kind-descriptor.js';
import type { Contribution } from '#lib/schema/plugin-unit.js';

export function compileTimePins(): void {
	// @ts-expect-error a read hook annotated with the mutable CstNode is rejected:
	// descriptor read hooks receive views
	const hookWidener: BlockKindDescriptor['getContentRange'] = (node: CstNode) => ({
		start: 0,
		end: node.raw.length
	});

	const painter: Contribution['paint'] = (block) => {
		// @ts-expect-error a plugin value's paint reads its block through the view
		block.text = '# changed\n';
		return [];
	};

	void [hookWidener, painter];
}

describe('plugin surface views', () => {
	it('a mutable Document reads as the view type with no conversion step', () => {
		const doc: Document = parse('# h\n\npara\n');
		const view: DocumentView = doc;
		expect(view.children).toHaveLength(2);
	});
});
