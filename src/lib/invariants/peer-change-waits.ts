/**
 * G1.351: no local `edit` is heard while a peer's change waits. A host hands each change over in
 * the bytes every `edit` it heard leaves, so a local write announced before a waiting change lands
 * reaches it in bytes without that change. The one route known to do it is an undo or redo started
 * from inside another's `edit`, which installs past the firm hold.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

export function checkNoEditWhileWaiting(op: string, waiting: number): InvariantViolation | null {
	if (op === 'applyChanges' || waiting === 0) return null;
	return {
		code: 'edit-while-peer-waits',
		message: `'${op}' was announced while ${waiting} peer change(s) waited, so a host hears it in bytes without them`
	};
}
