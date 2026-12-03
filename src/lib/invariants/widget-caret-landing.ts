/**
 * G1.115: a caret restored inside an inline widget that can show its source opens that source at
 * the byte asked for, and so does one at the end of a widget that typing there still extends (a
 * `#tag`). A restore that lands anywhere else must have met a widget with no source to show (an
 * emoji, an image), whose caret goes to the far edge.
 */

import { type InvariantViolation } from '@voithos-labs/aragonite/dev-checks';

/** A widget in the block, with whether its kind can show its source. */
export interface LandingWidget {
	start: number;
	end: number;
	kind: string;
	showsSource: boolean;
	/** Text typed at its end joins it, so a caret there is inside it. */
	takesTextAtEnd?: boolean;
}

/** Asked only of a restore that opened no source. */
export function checkWidgetCaretLanding(
	requested: number,
	landed: number | null,
	widgets: readonly LandingWidget[]
): InvariantViolation | null {
	if (landed === null) return null;
	const open = widgets.find((w) => w.end === requested && w.takesTextAtEnd && w.showsSource);
	if (open) {
		return {
			code: 'widget-caret-landing',
			message: `a caret restored at the end of the ${open.kind} widget at [${open.start}, ${open.end}), which typing there extends, left its source hidden`,
			detail: { requested, landed, widget: open }
		};
	}
	if (landed === requested) return null;
	const around = widgets.find((w) => w.start < requested && requested < w.end);
	if (!around?.showsSource) return null;
	return {
		code: 'widget-caret-landing',
		message: `a caret restored at ${requested}, inside the ${around.kind} widget at [${around.start}, ${around.end}), landed at ${landed}: a widget that can show its source opens it at the byte instead`,
		detail: { requested, landed, widget: around }
	};
}
