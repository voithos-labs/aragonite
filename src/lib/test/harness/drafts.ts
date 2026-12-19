// Draft registries for suites without a mounted editor: one that never commits, and one that
// commits through a harness's byte splice, as the editor wires its own.
import { createDraftRegistry } from '#lib/editor-actions/commit/draft-registry.svelte.js';
import {
	createDocumentStamps,
	type DocumentStamps
} from '#lib/editor-actions/commit/document-stamp.js';
import { serialize } from '#lib/core/serializer.js';
import type { DocumentView } from '#lib/core/node-views.js';
import { fixtureGrammar, parseFixture as parse } from '#lib/test/harness/fixture-grammar.js';
import type { TopHarness } from './editor-actions';
import { measured } from '#lib/tree-operations/top-level-starts.js';
import { createPluginAsking } from '#lib/schema/plugin-asking.js';

export function idleDraftRegistry(
	stamps: DocumentStamps = createDocumentStamps(),
	doc: () => DocumentView = () => parse('\n')
) {
	return createDraftRegistry({
		asking: createPluginAsking(),
		stamps,
		starts: { writing: () => false, vouch: () => true },
		events: { emit() {} },
		holds: { take() {} },
		doc,
		measured: () => measured(doc()),
		source: () => serialize(doc()),
		isReading: () => false,
		isOn: () => true,
		grammar: fixtureGrammar,
		writes: () => ({
			commitSource: async () => false,
			undoStep: async (_seed, run) => void (await run()),
			insert: async () => false
		})
	});
}

export function draftRegistryOver(h: TopHarness, stamps = createDocumentStamps()) {
	return createDraftRegistry({
		asking: createPluginAsking(),
		stamps,
		starts: h.deps.starts,
		events: h.events,
		holds: h.deps.holds,
		doc: () => h.deps.doc,
		measured: () => h.deps.bytes.measured(),
		source: () => h.deps.bytes.source(),
		isReading: () => false,
		isOn: () => true,
		grammar: fixtureGrammar,
		writes: () => ({
			commitSource: h.controller.commitSource,
			undoStep: (seed, run) => h.controller.undoStep(seed, run),
			insert: async () => false
		})
	});
}
