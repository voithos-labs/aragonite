/**
 * Says whether a commit is running. The commit steps in `editor-actions` bracket their synchronous
 * body with it, and the paint engine's dev check reads it so no block reads paint off a
 * half-applied tree (G1.23). It carries no build flag (G4.61).
 */

// A depth, not a boolean: a commit started from an `edit` handler must not end the outer one.
let depth = 0;

export function beginCommit(): void {
	depth++;
}

export function endCommit(): void {
	depth--;
}

export function isCommitInProgress(): boolean {
	return depth > 0;
}
