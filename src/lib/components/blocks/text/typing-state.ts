/**
 * What a block that hides markers keeps about typing, built once for the text block and the table
 * cell alike: where an insertion lands at a hidden edge, and the selection a composition's commit
 * replaces.
 */
import {
	createCompositionSeat,
	type CompositionSeat,
	type CompositionSeatDeps
} from './composition-seat';
import { createTypedPlacement, type TypedPlacement, type TypedPlacementDeps } from './edge-seat';

export interface TypingState {
	placement: TypedPlacement;
	compositionSeat: CompositionSeat;
}

export function createTypingState(deps: TypedPlacementDeps & CompositionSeatDeps): TypingState {
	return { placement: createTypedPlacement(deps), compositionSeat: createCompositionSeat(deps) };
}
