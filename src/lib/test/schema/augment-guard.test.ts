import { beforeEach, describe, expect, it } from 'vitest';
import type { PluginBlockKind } from '#lib/core/nodes.js';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import {
	registerKindWithView,
	augmentBuiltin,
	tryGetBlockKindDescriptor,
	FIXED_AT_REGISTRATION,
	type BlockKindAugmentation
} from '#lib/schema/block-kind-descriptor.js';
import { testView } from '#lib/test/harness/test-view.js';

const minimal = {
	gapEdges: 'none',
	mergeRole: 'not-mergeable',
	editable: true,
	supportsInline: false,
	view: testView()
} as const;

describe('augmentBuiltin on a kind', () => {
	it('throws for an unregistered kind (no accidental creation)', () => {
		const kind = declarePluginKind('neverRegistered');
		expect(() => augmentBuiltin(kind, { editable: false })).toThrow(/no base descriptor/i);
	});

	it('merges into a registered kind', () => {
		const kind = declarePluginKind('augmentablePlugin');
		registerKindWithView(kind, minimal);
		augmentBuiltin(kind, { renderImagesAsWidgets: true });
		expect(tryGetBlockKindDescriptor(kind)?.renderImagesAsWidgets).toBe(true);
	});
});

describe('container-group augments are gated on the registered category', () => {
	it('throws for a plugin kind registered as a leaf', () => {
		const kind = declarePluginKind('leafNoContainerAugment');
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

// Miss-analysis: the fixed fields were refused by the augment type alone, and no test augmented
// one through a cast, the way a JavaScript plugin reaches the runtime.
describe('fields fixed at registration refuse every augment', () => {
	let title: PluginBlockKind;
	beforeEach(() => {
		title = declarePluginKind('fixedTitle');
	});
	const lift = {
		firstChildBackspace: 'lift-first-child-keep-container',
		middleChildBackspace: 'default-merge'
	};
	const cases: { field: (typeof FIXED_AT_REGISTRATION)[number]; fields: () => object }[] = [
		{ field: 'view', fields: () => ({ view: testView() }) },
		{
			field: 'opener',
			fields: () => ({ opener: { priority: 1, tryOpen: () => null, interruptsParagraph: false } })
		},
		{ field: 'contextDependentKind', fields: () => ({ contextDependentKind: true }) },
		{ field: 'blockFocus', fields: () => ({ blockFocus: 'whole-block' }) },
		{ field: 'supportsInline', fields: () => ({ supportsInline: true }) },
		{ field: 'textPosition', fields: () => ({ textPosition: 'while-source-shows' }) },
		{
			field: 'contentStart',
			fields: () => ({ contentStart: { range: () => ({ start: 1, end: 1 }) } })
		},
		{
			field: 'container.reservedChrome',
			fields: () => ({ container: { reservedChrome: { kind: title } } })
		},
		{ field: 'container.unwrapRole', fields: () => ({ container: { unwrapRole: lift } }) }
	];

	it('names a case for every fixed field', () => {
		expect(cases.map((c) => c.field).sort()).toEqual([...FIXED_AT_REGISTRATION].sort());
	});

	function registerContainer(name: string) {
		const kind = declarePluginKind(name);
		registerKindWithView(kind, {
			...minimal,
			mergeRole: 'container',
			container: { contract: 'opaque', rebuildRaw: () => {} }
		});
		return kind;
	}

	for (const { field, fields } of cases) {
		it(`augmentBuiltin refuses ${field} and leaves the descriptor as registered`, () => {
			const kind = registerContainer(`fixed-${field.replace('.', '-')}`);
			const before = { ...tryGetBlockKindDescriptor(kind) };
			expect(() => augmentBuiltin(kind, fields() as BlockKindAugmentation)).toThrow(
				new RegExp(`augmentBuiltin: .*${field.replace('.', '\\.')}.*fixed at registration`)
			);
			expect(tryGetBlockKindDescriptor(kind)).toEqual(before);
		});
	}

	it('augmentBuiltin shares the refusal', () => {
		expect(() =>
			augmentBuiltin('blockquote', {
				container: { unwrapRole: lift }
			} as unknown as BlockKindAugmentation)
		).toThrow(/augmentBuiltin: .*container\.unwrapRole.*fixed at registration/);
	});

	// An explicit undefined would spread over the registered value, so presence alone refuses.
	it('refuses a fixed field set to undefined', () => {
		const kind = declarePluginKind('fixedUndefined');
		registerKindWithView(kind, { ...minimal, supportsInline: true });
		expect(() =>
			augmentBuiltin(kind, { supportsInline: undefined } as unknown as BlockKindAugmentation)
		).toThrow(/supportsInline.*fixed at registration/);
		expect(tryGetBlockKindDescriptor(kind)?.supportsInline).toBe(true);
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
