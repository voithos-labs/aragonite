/**
 * Changing the plugins an editor runs (`Editor.use`), all or nothing. The new list is installed,
 * the plugins leaving it are detached, the document is read again where the new list reads it
 * otherwise, and the plugins joining it are attached. A call that fails part way leaves the editor
 * running the list it ran, and says so on `error`.
 */
import { devChecksOn } from '@voithos-labs/aragonite/dev-checks';
import type { Document } from '../../core/nodes';
import { emitCommitError, type EditorEvents } from '../../editor-events';
import {
	failWrite,
	startsAlone,
	type OpenWriteCheck
} from '../../editor-actions/commit/reading-write-gate';
import type { EditorContributions } from '../../schema/editor-contributions';
import type { OwnSyntax } from '../../schema/own-syntax';
import { readsAlike } from '../../schema/own-syntax';
import type { EditorPluginContexts } from '../../schema/plugin-editor-context';
import type {
	InstalledPlugin,
	PluginError,
	PluginList,
	PluginsProp
} from '../../schema/plugin-unit';
import type { SelectionState } from '../../selection/selection-state.svelte';
import type { DocumentSwap } from './document-swap';

/** A plugin's own throw, or one naming no plugin: the re-read's, or a `use` refused. */
export type UseFailure = PluginError | { cause: unknown };

/** The plugins the editor runs: the list as written, its plugin values with their definitions
 *  read, the block types they hold, and the names turned on. */
export interface RunningList {
	entries: PluginsProp;
	units: readonly InstalledPlugin[];
	blocks: OwnSyntax;
	names: readonly string[];
}

export interface PluginListDeps {
	running(): RunningList;
	/** Makes `list` the one the editor runs; its definitions are read already. */
	runList(list: RunningList): void;
	installList(
		values: PluginList,
		previous?: readonly InstalledPlugin[]
	): readonly InstalledPlugin[];
	installOwn(kept: readonly InstalledPlugin[]): OwnSyntax;
	pluginContexts: Pick<EditorPluginContexts, 'detach' | 'attach' | 'attachAgain'>;
	documentSwap: Pick<DocumentSwap, 'reparse'>;
	contributions: Pick<EditorContributions, 'read'>;
	selectionState: Pick<SelectionState, 'batch'>;
	tree(): Document;
	starts: OpenWriteCheck['starts'];
	events: Pick<EditorEvents, 'emit'>;
	/** The reports a `use` in flight holds until its list is settled; null outside one. */
	afterUse: UseFailure[] | null;
	reportPluginError(error: PluginError): void;
}

/** The editor runs exactly the plugins it lists, with any one of them needs ahead of it. */
export const runningNames = (kept: readonly InstalledPlugin[]) => kept.map((unit) => unit.name);

export function createPluginListChange(deps: PluginListDeps): (next: PluginsProp) => void {
	const {
		runList,
		installList,
		installOwn,
		pluginContexts,
		documentSwap,
		contributions,
		selectionState,
		starts,
		events,
		reportPluginError
	} = deps;

	const hearFailure = (said: UseFailure) =>
		'plugin' in said ? reportPluginError(said) : emitCommitError(events, { error: said.cause });

	/** Installs `entries` (block types to `held`), detaches what leaves `was` into `detached`, runs
	 *  the new list, reads the document again where it reads differently, attaches what joins. */
	function changeList(
		entries: PluginsProp,
		was: RunningList,
		detached: string[],
		held: (blocks: OwnSyntax) => void
	): UseFailure | null {
		const kept = installList(entries, was.units);
		// A list that reads the text as the last one did keeps the tree, the selection and its types.
		const rereads = !readsAlike(was.units, kept);
		// Both lists' block types are held until the call lands, so one in both keeps its facts.
		const blocks = rereads ? installOwn(kept) : was.blocks;
		held(blocks);
		const names = runningNames(kept);
		// A plugin listed again with other options starts over on them.
		const replaced = (name: string) =>
			was.units.find((u) => u.name === name)?.contribution !==
			kept.find((u) => u.name === name)?.contribution;
		const leaving = was.names.filter((name) => !names.includes(name) || replaced(name));
		const joining = names.filter((name) => !was.names.includes(name) || replaced(name));
		// Before the new list runs: a plugin cleans up still turned on, so what it writes lands.
		for (const name of leaving) {
			detached.push(name);
			pluginContexts.detach(name);
		}
		runList({ entries, units: kept, blocks, names });
		try {
			if (rereads) documentSwap.reparse();
		} catch (cause) {
			return { cause };
		}
		return pluginContexts.attach(joining);
	}

	/** Turns plugins on and off, reading the document again where the new list reads it otherwise.
	 *  A call that fails part way leaves the editor running the list it ran and says so on `error`. */
	return function use(next: PluginsProp): void {
		// Started from a plugin's `setup` or cleanup while the list changes: refused as a write inside a
		// write is. A dev build throws into that plugin, whose report says it; production says it after.
		if (deps.afterUse) {
			const error = new Error('aragonite: `use` called while the plugin list is changing');
			if (devChecksOn) throw error;
			return void deps.afterUse.push({ cause: error });
		}
		// Before the list changes: the re-read below is a write, refused inside another.
		if (!startsAlone({ starts, events })) return;
		const was = deps.running();
		const tree = deps.tree();
		const entries = next;
		let failure = null as UseFailure | null;
		const waiting: UseFailure[] = [];
		// One selection change for the whole call, announced once the list is settled.
		selectionState.batch(() => {
			deps.afterUse = waiting;
			try {
				let blocks: OwnSyntax | null = null;
				// Until the new list is installed, every report waiting is its install's.
				let installSaid = Infinity;
				const detached: string[] = [];
				try {
					failure = changeList(entries, was, detached, (held) => {
						blocks = held;
						installSaid = waiting.length;
					});
				} catch (cause) {
					failure = { cause };
				}
				const own = blocks as OwnSyntax | null;
				if (!failure) return void (own !== was.blocks && was.blocks.release());
				// A list that never ran left nothing out, so what its install said is dropped.
				waiting.splice(0, installSaid);
				contributions.read(was.units);
				runList(was);
				if (own !== was.blocks) own?.release();
				try {
					if (deps.tree() !== tree) documentSwap.reparse();
				} catch (cause) {
					waiting.push({ cause });
				}
				pluginContexts.attachAgain(detached);
			} finally {
				// Settled before the batch announces, so a handler of that selection change may `use`.
				deps.afterUse = null;
			}
		});
		waiting.forEach(hearFailure);
		if (!failure) return;
		// Last: a dev build throws the re-read's failure back to the caller.
		if ('plugin' in failure) reportPluginError(failure);
		else failWrite({ events }, failure.cause);
	};
}
