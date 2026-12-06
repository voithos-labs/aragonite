/**
 * Whether the editor is asking a plugin for an answer in the middle of a gesture: a paste
 * rewrite, a command's `when`, a caret menu's `accepts` or `rows`, a selection action's `capture`
 * or `rows`. A write from inside one lands in the middle of the gesture that asked, so while one
 * runs, and while a paste that asked lands, every call that writes is refused (G1.262).
 */

import { devWarn } from '@voithos-labs/aragonite/dev-checks';

export interface PluginAsking {
	/** Runs `ask`, a plugin's callback, refusing writes until it returns. */
	asking<T>(ask: () => T): T;
	/** Runs `gesture`, which asks plugins and then lands their answers, refusing writes until it
	 *  settles: a write a plugin put off past its answer would land inside it. */
	awaiting<T>(gesture: () => Promise<T>): Promise<T>;
	/** True while a plugin is being asked, with a dev warning naming `call`; the caller writes nothing. */
	refuses(call: string): boolean;
}

export function createPluginAsking(): PluginAsking {
	let depth = 0;
	return {
		asking(ask) {
			depth++;
			try {
				return ask();
			} finally {
				depth--;
			}
		},
		async awaiting(gesture) {
			depth++;
			try {
				return await gesture();
			} finally {
				depth--;
			}
		},
		refuses(call) {
			if (depth === 0) return false;
			devWarn(
				'write-while-asked',
				`${call} was called while the editor asked a plugin for an answer, so it wrote nothing`
			);
			return true;
		}
	};
}
