import { describe, expect, it } from 'vitest';
import {
	registerKindWithView,
	augmentBuiltin,
	tryGetBlockKindDescriptor
} from '#lib/schema/block-kind-descriptor.js';
import { testView } from '#lib/test/harness/test-view.js';
import { kindNamed } from '#lib/test/harness/test-kinds.js';

const minimal = {
	gapEdges: 'none',
	mergeRole: 'not-mergeable',
	editable: true,
	supportsInline: false,
	view: testView()
} as const;

describe('augmentBuiltin on a kind', () => {
	it('throws for an unregistered kind (no accidental creation)', () => {
		const kind = kindNamed('neverRegistered');
		expect(() => augmentBuiltin(kind, { editable: false })).toThrow(/no base descriptor/i);
	});

	it('merges into a registered kind', () => {
		const kind = kindNamed('augmentablePlugin');
		registerKindWithView(kind, minimal);
		augmentBuiltin(kind, { renderImagesAsWidgets: true });
		expect(tryGetBlockKindDescriptor(kind)?.renderImagesAsWidgets).toBe(true);
	});
});

describe('container-group augments are gated on the registered category', () => {
	it('throws for a plugin kind registered as a leaf', () => {
		const kind = kindNamed('leafNoContainerAugment');
		registerKindWithView(kind, minimal);
		expect(() => augmentBuiltin(kind, { container: { rebuildRaw: () => {} } })).toThrow(
			/registered as a leaf/
		);
	});

	it('augmentBuiltin shares the gate: a built-in leaf refuses container fields', () => {
		expect(() => augmentBuiltin('paragraph', { container: { rebuildRaw: () => {} } })).toThrow(
			/registered as a leaf/
		);
	});
});

describe('augmentBuiltin: the one allowed built-in wire-up', () => {
	it('merges into a built-in descriptor', () => {
		const original = tryGetBlockKindDescriptor('paragraph')!;
		try {
			augmentBuiltin('paragraph', { renderImagesAsWidgets: false });
			expect(tryGetBlockKindDescriptor('paragraph')?.renderImagesAsWidgets).toBe(false);
		} finally {
			augmentBuiltin('paragraph', { renderImagesAsWidgets: original.renderImagesAsWidgets });
		}
	});
});

/** Never called: `npm run check` fails once a directive inside goes unused. The augment's one
 *  caller in production and the tests' patches are TypeScript, so its type is the refusal. */
export function fixedFieldPins(): void {
	// @ts-expect-error a field another field constrains is fixed at registration
	augmentBuiltin('table', { supportsInline: true });
	// @ts-expect-error a group field fixed at registration, the same
	augmentBuiltin('blockquote', { container: { reservedChrome: { kind: 'paragraph' } } });
}
