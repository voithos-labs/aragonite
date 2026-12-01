/**
 * The store the editor's own registrations are built on: a key per entry, register-once, and
 * cleared by the test reset except for the editor's own (a built-in key, or one `registerCore`
 * stored). On a dev server a registration inside `registerAsCore` replaces the editor's own entry.
 */
import { registerOnce } from './register-once';
import { enrollTestReset } from './registry-reset';

export interface PluginRegistry<K, V> {
	/** Throws on a taken key, `conflict` being the message; a dev server replaces instead. */
	register(key: K, value: V, conflict?: string): void;
	/** `register` for an editor built-in whose key `isBuiltin` can't recognize, kept by the reset. */
	registerCore(key: K, value: V, conflict?: string): void;
	/** Replace a registered key's value in place, keeping its position. */
	update(key: K, value: V): void;
	has(key: K): boolean;
	get(key: K): V | undefined;
	/** Every entry, in registration order. */
	entries(): [K, V][];
}

export interface PluginRegistryOptions<K> {
	/** The registering function's name, which starts the default duplicate message. */
	label: string;
	/** A built-in key survives the test reset. */
	isBuiltin: (key: K) => boolean;
	/** Runs after every change, the reset included, so a derived cache can drop itself. */
	onChange?: () => void;
}

let coreDepth = 0;

/** Runs the editor's own bootstrap registrations, which may replace its own entries on a dev
 *  server's re-evaluation. */
export function registerAsCore(register: () => void): void {
	coreDepth++;
	try {
		register();
	} finally {
		coreDepth--;
	}
}

// Creating a registry enrolls its reset, so no registry can be left out of the reset.
export function createPluginRegistry<K, V>(
	options: PluginRegistryOptions<K>
): PluginRegistry<K, V> {
	const entries = new Map<K, { value: V; core: boolean }>();
	const changed = () => options.onChange?.();
	const editorOwned = (key: K) => entries.get(key)?.core === true || options.isBuiltin(key);

	enrollTestReset(() => {
		for (const key of [...entries.keys()]) if (!editorOwned(key)) entries.delete(key);
		changed();
	});

	const store = (key: K, value: V, conflict: string | undefined, core: boolean) => {
		const taken = entries.has(key);
		registerOnce(
			taken,
			taken && coreDepth > 0 && editorOwned(key),
			() => {
				entries.set(key, { value, core });
				changed();
			},
			conflict ??
				`${options.label}: "${String(key)}" is already registered. Registrations are register-once.`
		);
	};

	return {
		register: (key, value, conflict) => store(key, value, conflict, false),
		registerCore: (key, value, conflict) => registerAsCore(() => store(key, value, conflict, true)),
		update(key, value) {
			const entry = entries.get(key);
			if (!entry)
				throw new Error(`${options.label}: cannot update "${String(key)}"; it is not registered`);
			entries.set(key, { ...entry, value });
			changed();
		},
		has: (key) => entries.has(key),
		get: (key) => entries.get(key)?.value,
		entries: () => [...entries].map(([key, entry]) => [key, entry.value])
	};
}
