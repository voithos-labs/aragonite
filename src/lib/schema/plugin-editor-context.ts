/**
 * One editor's view for each plugin it runs: the `Editor` a plugin value's `setup`, commands and
 * drawings get. What a plugin adds through it is disposed when the plugin is turned off or the
 * editor unmounts, and an error it raises is reported once, through the editor's own report.
 */
import {
	onPluginEvent,
	type EditorEventMap,
	type EditorEvents,
	type PluginEventReads
} from '../editor-events';
import { modeOf } from '../presentation-mode';
import type { EditorView, Pin, View } from './view';
import type { PresentationMode } from '../presentation-mode';
import { insertRows } from './insert-catalogue';
import type { Draft } from './drafts';
import type { PluginActivation } from './plugin-activation';
import type { Editor, InstalledPlugin, PluginError } from './plugin-unit';
import type { Command } from './plugin-command';
import type { CaretMenu } from './caret-menu';

export interface EditorPluginContexts {
	/** Runs every turned-on plugin's `setup`, once the editor is mounted.
	 *  One that throws is reported and left with nothing attached; the rest attach. */
	attachAll(): void;
	/** Attaches the plugins `use` turned on, all or none: the first throw is returned, with
	 *  everything the call attached taken back. */
	attach(pluginNames: readonly string[]): PluginError | null;
	/** `attachAll` for the plugins a failed `use` had detached. */
	attachAgain(pluginNames: readonly string[]): void;
	/** Disposes what a plugin `use` turned off added, and forgets its views. A cleanup that throws
	 *  is reported; the plugin is detached all the same. */
	detach(pluginName: string): void;
	/** The editor a plugin value sees, scoped to it, as its `setup` and its drawings get it. */
	editor(pluginName: string): Editor;
	/** The `Editor` a running plugin value's `setup` and commands get: one per plugin, kept while a
	 *  `use` keeps the plugin and dropped when it's turned off. */
	scoped(pluginName: string): Editor | undefined;
	dispose(): void;
}

// Editor ids counted up across the process: `editor-1`, `editor-2`, … Stable for the life of a
// mount, so a plugin can key its per-editor state on `editor.id`.
let n = 0;
export const mintEditorId = () => `editor-${++n}`;

/** One callback an attach runs for `plugin`, answering the cleanup it registered, if any. */
interface AttachStep {
	plugin: string;
	run(): void | (() => void);
}

export function createEditorPluginContexts(deps: {
	editorId: string;
	element: () => HTMLElement;
	events: Pick<EditorEvents, 'on'>;
	getPresentationMode: () => PresentationMode;
	getTheme: () => string;
	activation: PluginActivation;
	/** The instance's own entry points; the editor only delegates. */
	runCommand: (command: Command<unknown, never> | string, arg?: unknown) => boolean;
	canRunCommand: (command: Command<unknown, never> | string, arg?: unknown) => boolean;
	claims: (event: KeyboardEvent) => boolean;
	openMenu: (menu: CaretMenu<unknown>, query?: string) => boolean;
	openRows: Editor['openRows'];
	doc: () => Editor['doc'];
	selection: () => Editor['selection'];
	select: Editor['select'];
	view: EditorView;
	/** What `Editor.on` makes of the channel's payloads. */
	pluginEvents: () => PluginEventReads;
	blockAt: Editor['blockAt'];
	canImportImages: () => boolean;
	importImages: Editor['importImages'];
	/** Asks `plugin`'s paint again. */
	repaint: (plugin: string, blocks?: Parameters<Editor['repaint']>[0]) => void;
	/** A draft; `plugin` names the plugin it's refused for once that plugin is off. */
	edit: (plugin?: string) => Draft;
	/** The plugin values this editor runs, with what each contributed. */
	units: () => readonly InstalledPlugin[];
	pluginNames: () => readonly string[];
	report: (error: PluginError) => void;
}): EditorPluginContexts {
	const editors = new Map<string, Editor>();
	const disposers: { plugin: string; dispose: () => void }[] = [];
	const { report } = deps;
	const reportThrown = (error: PluginError | null) => void (error && report(error));

	function editorFor(plugin: string): Editor {
		let editor = editors.get(plugin);
		if (!editor) editors.set(plugin, (editor = scopedEditor(plugin)));
		return editor;
	}

	/** Runs `call`, reporting a throw under the plugin's name. */
	function asPlugin<T>(plugin: string, doing: string, call: () => T): T | undefined {
		try {
			return call();
		} catch (cause) {
			report({ plugin, doing, cause });
			return undefined;
		}
	}

	/** What `add` puts on the view comes off with its plugin, as a listener does; it hands its own
	 *  way out back, and calls `gone` if it comes off first. */
	function comesOffWith(plugin: string, add: (gone: () => void) => () => void): () => void {
		const disposer = { plugin, dispose: () => {} };
		disposers.push(disposer);
		disposer.dispose = add(() => void disposeOne(disposer));
		return () => reportThrown(disposeOne(disposer));
	}

	function scopedView(plugin: string): View {
		const { view } = deps.view;
		return {
			...view,
			overlay(el, at, gone) {
				return comesOffWith(plugin, (off) =>
					view.overlay(el, at, () => {
						off();
						if (gone) asPlugin(plugin, 'overlay gone', gone);
					})
				);
			},
			pin(el, at, gone) {
				let pin: Pin | undefined;
				const off = comesOffWith(plugin, (off) => {
					pin = view.pin(el, at, () => {
						off();
						if (gone) asPlugin(plugin, 'pin gone', gone);
					});
					return pin.off;
				});
				return { move: (to) => pin?.move(to), off };
			},
			track(measure) {
				return comesOffWith(plugin, () =>
					view.track(() => {
						const write = asPlugin(plugin, 'track', measure);
						return write && (() => asPlugin(plugin, 'track', write));
					})
				);
			}
		};
	}

	function scopedEditor(plugin: string): Editor {
		const view = scopedView(plugin);
		return {
			id: deps.editorId,
			get element() {
				return deps.element();
			},
			get plugins() {
				return deps.pluginNames();
			},
			get mode() {
				return modeOf(deps.getPresentationMode());
			},
			get theme() {
				return deps.getTheme();
			},
			get inserts() {
				return insertRows(deps.activation);
			},
			get doc() {
				return deps.doc();
			},
			get selection() {
				return deps.selection();
			},
			get canImportImages() {
				return deps.canImportImages();
			},
			view,
			on(event, listen) {
				const channel: Pick<EditorEvents, 'on'> = {
					on: (name, hear) => listenAs(plugin, name, hear)
				};
				const dispose = onPluginEvent(channel, deps.pluginEvents(), event, listen);
				const disposer = { plugin, dispose };
				disposers.push(disposer);
				return () => reportThrown(disposeOne(disposer));
			},
			run: (command: Command<unknown, never> | string, arg?: unknown) =>
				deps.runCommand(command, arg),
			can: (command: Command<unknown, never> | string, arg?: unknown) =>
				deps.canRunCommand(command, arg),
			claims: (event) => deps.claims(event),
			openMenu: (menu, query) => deps.openMenu(menu as CaretMenu<unknown>, query),
			openRows: (action, range, anchor, pointer) => deps.openRows(action, range, anchor, pointer),
			edit: () => deps.edit(plugin),
			blockAt: (at) => deps.blockAt(at),
			select: (input) => deps.select(input),
			repaint: (blocks) => deps.repaint(plugin, blocks),
			importImages: (files, place) => deps.importImages(files, place)
		};
	}

	// A throw is reported naming the plugin; an `error` listener's would report back to itself.
	function listenAs<K extends keyof EditorEventMap>(
		plugin: string,
		event: K,
		listen: (payload: EditorEventMap[K]) => void
	): () => void {
		if (event === 'error') return deps.events.on(event, listen);
		return deps.events.on(event, (payload) => {
			try {
				listen(payload);
			} catch (cause) {
				report({ plugin, doing: `on('${event}')`, cause });
			}
		});
	}

	/** What attaching runs, in order: each plugin value's `setup`; `names` keeps only those plugins. */
	function attachSteps(names: ReadonlySet<string> | null): AttachStep[] {
		const steps: AttachStep[] = [];
		for (const { name, contribution } of deps.units()) {
			const { setup } = contribution;
			if (setup && (!names || names.has(name)))
				steps.push({ plugin: name, run: () => setup(editorFor(name)) });
		}
		return steps;
	}

	/** Attaches each plugin whole or not at all: one that throws loses what it had attached and is
	 *  handed to `failed`, whose `false` stops the rest. Returns the plugins attached, in order. */
	function attach(
		names: ReadonlySet<string> | null,
		failed: (error: PluginError) => boolean
	): string[] {
		const attached = new Set<string>();
		const dropped = new Set<string>();
		for (const { plugin, run } of attachSteps(names)) {
			if (dropped.has(plugin)) continue;
			try {
				const dispose = run();
				if (typeof dispose === 'function') disposers.push({ plugin, dispose });
				attached.add(plugin);
			} catch (cause) {
				attached.delete(plugin);
				dropped.add(plugin);
				remove(plugin).forEach(report);
				if (!failed({ plugin, doing: 'setup', cause })) break;
			}
		}
		return [...attached];
	}

	/** Runs `disposer` once; what its cleanup threw, or null. */
	function disposeOne(disposer: { plugin: string; dispose: () => void }): PluginError | null {
		const at = disposers.indexOf(disposer);
		if (at < 0) return null;
		disposers.splice(at, 1);
		try {
			disposer.dispose();
			return null;
		} catch (cause) {
			return { plugin: disposer.plugin, doing: 'dispose', cause };
		}
	}

	/** Disposes everything `plugin` added and forgets its views; what its cleanups threw. */
	function remove(plugin: string): PluginError[] {
		const thrown = disposers
			.filter((disposer) => disposer.plugin === plugin)
			.map(disposeOne)
			.filter((error) => error !== null);
		editors.delete(plugin);
		return thrown;
	}

	return {
		editor: editorFor,
		scoped: (pluginName) =>
			deps.units().some((unit) => unit.name === pluginName) ? editorFor(pluginName) : undefined,
		attachAll: () => void attach(null, (error) => (report(error), true)),
		attachAgain: (pluginNames) =>
			void attach(new Set(pluginNames), (error) => (report(error), true)),
		attach(pluginNames) {
			let failure = null as PluginError | null;
			const attached = attach(new Set(pluginNames), (error) => ((failure = error), false));
			if (failure) for (const plugin of attached.reverse()) remove(plugin).forEach(report);
			return failure;
		},
		detach: (pluginName) => remove(pluginName).forEach(report),
		dispose() {
			for (const disposer of [...disposers]) reportThrown(disposeOne(disposer));
		}
	};
}
