import type { AmbientPrefix } from '../../../block-component';
import type { ListItemMetadata } from '../../../core/nodes';
import { devWarn } from '@voithos-labs/aragonite/dev-checks';

function isTaskMarkerChecked(taskMarker: string): boolean {
	const c = taskMarker[1];
	return c === 'x' || c === 'X';
}

export function buildTaskItemAmbient(
	metadata: ListItemMetadata | undefined,
	onToggle: () => void
): AmbientPrefix {
	const listMarker = metadata?.marker ?? '- ';

	const taskMarkerPresent = metadata?.taskMarker != null;
	if (metadata && metadata.taskItem !== taskMarkerPresent) {
		devWarn('ListItemBlock', 'taskItem / taskMarker inconsistent, rendering as plain list item', {
			taskItem: metadata.taskItem,
			taskMarker: metadata.taskMarker
		});
	}

	if (!metadata?.taskItem || !metadata.taskMarker) {
		return listMarker;
	}

	const boxStart = listMarker.length;
	return {
		text: listMarker + metadata.taskMarker,
		interactive: [
			{
				start: boxStart,
				end: boxStart + 3,
				className: 'task-checkbox',
				role: 'checkbox',
				// Read from the marker already in the render key, not a second checked field.
				ariaChecked: isTaskMarkerChecked(metadata.taskMarker),
				// The drawn box is taller than the text beside it, so it centres on the box.
				dragAnchor: true,
				onClick: onToggle
			},
			// The list marker gets a span of its own: the rendered modes collapse it, as GitHub draws
			// the box at the margin, and source mode pads it to the list's marker column.
			{ start: 0, end: boxStart, className: 'task-list-marker', onClick: () => {} }
		]
	};
}
