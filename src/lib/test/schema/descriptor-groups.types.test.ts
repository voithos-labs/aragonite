import { describe, expect, it } from 'vitest';
import { declarePluginKind } from '#lib/schema/plugin-kind.js';
import {
	attachBuiltinViews,
	augmentBuiltin,
	getBlockKindDescriptor,
	registerKindWithView,
	registerBuiltinBlockKind,
	type BlockKindRegistration
} from '#lib/schema/block-kind-descriptor.js';
import { testView } from '#lib/test/harness/test-view.js';
import type { BlockOpener } from '#lib/schema/block-openers.js';

const leaf = {
	gapEdges: 'none',
	mergeRole: 'not-mergeable',
	editable: true,
	supportsInline: false,
	view: testView()
} as const;

const group = { contract: 'opaque', rebuildRaw: () => {} } as const;
const range = () => ({ start: 0, end: 0 });

// ── Compile-time pins (G3.10) ───────────────────────────────────────────────
// Never called: `npm run check` is the gate, and an unused `@ts-expect-error` means a meaningless
// field pairing compiles again. A bracketed id names its row in `schema/registration-pairs.ts`.
const typePins = (): void => {
	const kind = declarePluginKind('groups-pin');
	const title = declarePluginKind('groups-pin-title');

	// @ts-expect-error [content-start-without-range] a content-start Backspace with no range never fires
	registerKindWithView(kind, { ...leaf, contentStart: { backspace: 'demote-first' } });
	// @ts-expect-error the flat content-start Backspace field is gone from the registration
	registerKindWithView(kind, { ...leaf, contentStartBackspace: 'demote-first' });

	// @ts-expect-error [whole-block-inline] a whole-block unit has no caret positions for inline content
	registerKindWithView(kind, { ...leaf, blockFocus: 'whole-block', supportsInline: true });

	// @ts-expect-error [container-inline] a container's text lives in its children, not its own bytes
	registerKindWithView(kind, { ...leaf, supportsInline: true, container: group });

	// @ts-expect-error [whole-block-content-start] a whole-block unit has no caret, so no content start
	registerKindWithView(kind, { ...leaf, blockFocus: 'whole-block', contentStart: { range } });

	registerKindWithView(kind, {
		...leaf,
		blockFocus: 'whole-block',
		// @ts-expect-error a whole-block unit has no text a caret reaches, shown or not
		textPosition: 'while-source-shows'
	});
	// @ts-expect-error a container's text sits in its children
	registerKindWithView(kind, { ...leaf, container: group, textPosition: 'while-source-shows' });
	registerKindWithView(kind, { ...leaf, textPosition: 'while-source-shows' });

	// @ts-expect-error [whole-block-title-row] a title row means the block is never childless
	registerKindWithView(kind, {
		...leaf,
		blockFocus: 'whole-block',
		container: { ...group, reservedChrome: { kind: title } }
	});

	registerKindWithView(kind, {
		...leaf,
		container: {
			...group,
			reservedChrome: { kind: title },
			unwrapRole: {
				// @ts-expect-error [title-row-first-child-strategy] lifting child 0 carries the title row out
				firstChildBackspace: 'lift-first-child-keep-container',
				middleChildBackspace: 'default-merge'
			}
		}
	});

	registerKindWithView(kind, {
		...leaf,
		container: {
			...group,
			unwrapRole: {
				// @ts-expect-error [keep-title-row-without-one] keeping a missing title row is a dead key
				firstChildBackspace: 'keep-reserved-chrome',
				middleChildBackspace: 'default-merge'
			}
		}
	});

	registerKindWithView(kind, {
		...leaf,
		container: {
			...group,
			reservedChrome: { kind: title },
			unwrapRole: {
				// @ts-expect-error [title-row-first-child-strategy] a title row implies its own strategy
				firstChildBackspace: 'keep-reserved-chrome',
				middleChildBackspace: 'default-merge'
			}
		}
	});

	// @ts-expect-error a title row lives in the container group, never on a leaf
	registerKindWithView(kind, { ...leaf, reservedChrome: { kind: title } });

	const opener: BlockOpener = { priority: 1, tryOpen: () => null, interruptsParagraph: false };
	// @ts-expect-error [context-dependent-opener] the container rebuilds the kind, so no line opens it
	registerKindWithView(kind, { ...leaf, contextDependentKind: true, opener });
	registerKindWithView(kind, { ...leaf, contextDependentKind: true });
	registerKindWithView(kind, { ...leaf, opener });

	// An augment could assemble any pair above behind the registration's back, so it takes none.
	// @ts-expect-error focus is fixed at registration
	augmentBuiltin(kind, { blockFocus: 'whole-block' });
	// @ts-expect-error inline support is fixed at registration
	augmentBuiltin(kind, { supportsInline: true });
	// @ts-expect-error so is whether its text shows only on a click, which focus constrains
	augmentBuiltin(kind, { textPosition: 'while-source-shows' });
	// @ts-expect-error the content start is fixed at registration
	augmentBuiltin(kind, { contentStart: { range } });
	// @ts-expect-error the opener is fixed at registration, so no grammar change slips in late
	augmentBuiltin(kind, { opener });
	// @ts-expect-error so is whether the kind's container owns its syntax
	augmentBuiltin(kind, { contextDependentKind: true });
	// @ts-expect-error the flat content-start Backspace field is gone from the augment too
	augmentBuiltin(kind, { contentStartBackspace: 'demote-first' });
	// @ts-expect-error a title row is fixed at registration
	augmentBuiltin(kind, { container: { reservedChrome: { kind: title } } });
	augmentBuiltin(kind, {
		container: {
			// @ts-expect-error the unwrap strategies are fixed at registration
			unwrapRole: {
				firstChildBackspace: 'lift-first-child-keep-container',
				middleChildBackspace: 'default-merge'
			}
		}
	});

	// A widened value skips the excess-property check, so the fixed fields are typed `never`.
	const widenedFocus = { label: 'x', blockFocus: 'whole-block' as const };
	// @ts-expect-error a widened value can't carry a fixed field past the augment either
	augmentBuiltin(kind, widenedFocus);
	const widenedGroup = { contract: 'opaque' as const, reservedChrome: { kind: title } };
	// @ts-expect-error nor a fixed container field inside a widened group
	augmentBuiltin(kind, { container: widenedGroup });
};
void typePins;

// ── Compile-time pins (G3.15) ───────────────────────────────────────────────
// A kind and the view that draws it are one registration, so a kind with no view can't be written.
const viewPins = (): void => {
	const kind = declarePluginKind('view-pin');
	const { view, ...viewless } = leaf;

	// @ts-expect-error a plugin kind registers with its view
	registerKindWithView(kind, viewless);
	// @ts-expect-error the viewless route is for built-ins, whose views attach from the component layer
	registerBuiltinBlockKind(kind, viewless);
	registerBuiltinBlockKind('paragraph', viewless);
	// @ts-expect-error the view is fixed at registration
	augmentBuiltin(kind, { view });
	// @ts-expect-error every standalone built-in gets a view, so a table missing one doesn't compile
	attachBuiltinViews({ paragraph: view });
};
void viewPins;

// ── Normalization into the flat read shape ─────────────────────────────────

describe('registerKindWithView flattens the descriptor groups', () => {
	it('writes a content start into the range and Backspace fields the editor reads', () => {
		const kind = declarePluginKind('groups-content-start');
		registerKindWithView(kind, {
			...leaf,
			supportsInline: true,
			contentStart: { range, backspace: 'demote-first' }
		});

		const d = getBlockKindDescriptor(kind);
		expect(d.getContentRange).toBe(range);
		expect(d.contentStartBackspace).toBe('demote-first');
		expect('contentStart' in d).toBe(false);
	});

	it('gives a title-row container the strategy that keeps child 0', () => {
		const kind = declarePluginKind('groups-chrome');
		registerKindWithView(kind, {
			...leaf,
			container: {
				...group,
				reservedChrome: { kind: declarePluginKind('groups-chrome-title') },
				unwrapRole: { middleChildBackspace: 'default-merge' }
			}
		});

		expect(getBlockKindDescriptor(kind).unwrapRole).toEqual({
			firstChildBackspace: 'keep-reserved-chrome',
			middleChildBackspace: 'default-merge'
		});
	});

	it('gives a title-row container with no unwrap role the strategy that keeps child 0', () => {
		const kind = declarePluginKind('groups-chrome-bare');
		registerKindWithView(kind, {
			...leaf,
			container: { ...group, reservedChrome: { kind: declarePluginKind('groups-bare-title') } }
		});

		expect(getBlockKindDescriptor(kind).unwrapRole).toEqual({
			firstChildBackspace: 'keep-reserved-chrome',
			middleChildBackspace: 'default-merge'
		});
	});

	// A widened flat descriptor escapes the types, so the runtime strip is what keeps the group
	// the only source; the cast stands in for a JS caller.
	it('drops a flat content range that arrives outside the group', () => {
		const kind = declarePluginKind('groups-widened');
		registerKindWithView(kind, {
			...getBlockKindDescriptor('heading'),
			view: testView()
		} as BlockKindRegistration);

		const d = getBlockKindDescriptor(kind);
		expect(d.getContentRange).toBeUndefined();
		expect(d.contentStartBackspace).toBeUndefined();
	});
});
