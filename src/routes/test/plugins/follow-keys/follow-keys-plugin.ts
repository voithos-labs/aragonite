/**
 * An `@name` chip that follows on the click the host picked for links, for the e2e suites that drive
 * a follow widget's keys and the event its `follow` gets: the chip is a tab stop in every mode,
 * its name in a span of its own, and holds a button. The harness records each follow on
 * `window.__followedChips`, the event each got on `window.__chipEvents`, and each press of the
 * button on `window.__chipButtons`. Dev and e2e harness only.
 */
import { definePlugin, inline } from '#lib/plugin.js';

type Records = '__followedChips' | '__chipButtons' | '__chipEvents';

function record(list: Records, name: string): void {
	((window as Partial<Record<Records, string[]>>)[list] ??= []).push(name);
}

const chip = inline({
	name: 'chip',
	label: 'Follow chip',
	prefix: '@',
	match: /@[a-z]+/,
	read: (m) => ({ name: m[0].slice(1) }),
	sample: 'go to @home',
	widget: { delete: 'whole', arrows: 'over', click: 'follow' },
	follow: ({ name }, _editor, event) => {
		record('__followedChips', name);
		const keys = ['shiftKey', 'ctrlKey', 'metaKey', 'altKey'] as const;
		const held = keys.filter((key) => event[key]).map((key) => `+${key.slice(0, -3)}`);
		const on = event.target instanceof Element ? event.target.className : '';
		record('__chipEvents', `${event.type}${held.join('')} on ${on}`);
	},
	draw(target, { data }) {
		const stop = document.createElement('span');
		stop.className = 'follow-chip';
		stop.tabIndex = 0;
		const name = document.createElement('span');
		name.className = 'follow-chip-name';
		name.textContent = data.name;
		stop.append(name);
		const button = document.createElement('button');
		button.className = 'follow-chip-button';
		button.textContent = 'x';
		button.addEventListener('click', () => record('__chipButtons', data.name));
		stop.append(button);
		target.append(stop);
		return {};
	}
});

export const followKeysPlugin = definePlugin({
	name: 'follow-keys',
	version: '1.0.0',
	editor: '*',
	contributes: () => ({ inlines: [chip] })
});
