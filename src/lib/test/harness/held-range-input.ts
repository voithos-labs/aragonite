// The held-range input for a suite with no editor: one never mounted, or a focusable element in a
// root the suite built, standing where the editor mounts its own.
import type { HeldRangeInput } from '#lib/selection/native-bridge.js';

export const unmountedRangeInput: HeldRangeInput = { el: () => null, park: () => null };

export function rangeInputIn(root: HTMLElement): HeldRangeInput {
	const input = document.createElement('div');
	input.setAttribute('contenteditable', 'true');
	input.setAttribute('data-whole-block-input', '');
	root.appendChild(input);
	return {
		el: () => input,
		park() {
			input.focus();
			return input;
		}
	};
}
