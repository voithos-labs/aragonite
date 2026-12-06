// Block sources a suite fills by hand, for the engine's readers (the overlay, hover, inline widgets)
// without a plugin: each holds decorations by block path, handed out a block at a time.
import { pathKey } from '#lib/decorations/buckets.js';
import type { BlockSource } from '#lib/decorations/block-paint.js';
import type { Decoration } from '#lib/decorations/types.js';

export interface FixturePaint extends BlockSource {
	/** Replaces every decoration the source holds; each block's readers hear only their own. */
	set(decs: readonly Decoration[]): void;
}

const NONE: readonly Decoration[] = Object.freeze([]);

export function fixturePaint(name: string, decs: readonly Decoration[] = []): FixturePaint {
	let held = $state.raw(decs);
	const byPath = $derived.by(() => {
		const map = new Map<string, Decoration[]>();
		for (const dec of held) {
			const key = pathKey(dec.path);
			const list = map.get(key);
			if (list) list.push(dec);
			else map.set(key, [dec]);
		}
		return map;
	});
	return {
		name,
		decorationsOf: (_node, path) => byPath.get(pathKey(path)) ?? NONE,
		set: (next) => void (held = next)
	};
}

/** A list of fixture sources in precedence order, which an engine reads as its `blockSources`. */
export function fixturePaints() {
	let list = $state.raw<readonly FixturePaint[]>([]);
	return {
		read: (): readonly BlockSource[] => list,
		add(name: string, decs: readonly Decoration[] = []): FixturePaint {
			const source = fixturePaint(name, decs);
			list = [...list, source];
			return source;
		},
		drop(source: FixturePaint): void {
			list = list.filter((each) => each !== source);
		}
	};
}
