/**
 * Document bytes kept on their place through every write, for what a host pins at one. Each write
 * moves them as it lands, the way `mapPos` does with text typed at the byte ahead of it, and before
 * any `edit` listener runs: a listener that puts a byte somewhere itself is never moved past the
 * same write a second time. Nothing follows the writes while no byte is held.
 */
import { mapPos } from '../../tree-operations/byte-changes';
import type { WriteAndUndo } from './edit-changes';

export interface FollowedByte {
	/** Where it stands now; set it to put it elsewhere. One past the document's end stays as far past
	 *  it through every write. */
	at: number;
	release(): void;
}

export interface FollowedBytes {
	hold(at: number): FollowedByte;
}

export function createFollowedBytes(
	/** Hears each write from the call on (`edit-changes.ts :: followChanges`). */
	follow: (heard: (read: () => WriteAndUndo) => void) => () => void
): FollowedBytes {
	const held = new Set<FollowedByte>();
	let unfollow: (() => void) | null = null;

	function heard(read: () => WriteAndUndo): void {
		const { changes } = read();
		for (const byte of held) byte.at = mapPos(byte.at, changes);
	}

	return {
		hold(at) {
			const byte: FollowedByte = {
				at,
				release() {
					if (!held.delete(byte) || held.size > 0) return;
					unfollow?.();
					unfollow = null;
				}
			};
			held.add(byte);
			unfollow ??= follow(heard);
			return byte;
		}
	};
}
