/**
 * Shows the other people in a document: each one's caret as a thin line in their color, with their
 * name on it while they write and while the pointer is near, and a tint over what they select.
 * Written as an outside author would write it, from the published entries alone.
 *
 * One `presence()` serves one editor: list its `plugin`, and hand `show` each message you hear
 * about somebody, their place in this editor's own bytes. Between messages it keeps them in place.
 */
import {
	definePlugin,
	mapPos,
	type Block,
	type Editor,
	type Paint,
	type Pin,
	type Plugin
} from '@voithos-labs/aragonite/plugin';
import './presence.css';

/** Somebody else in the document. */
export interface Peer {
	readonly id: string;
	readonly name: string;
	/** Any CSS color, a `var()` of the page's own included. */
	readonly color: string;
	readonly anchor: number;
	readonly head: number;
}

export interface Presence {
	readonly plugin: Plugin;
	/** Puts `peer` where they say they are; `writing` shows their name for a moment. */
	show(peer: Peer, writing?: boolean): void;
	leave(id: string): void;
}

export function presence(): Presence {
	const people = new Map<string, Person>();
	let editor: Editor | null = null;

	function place(person: Person): void {
		if (person.pin) person.pin.move(person.head);
		else
			person.pin =
				editor?.view.pin(person.caret, person.head, () => {
					person.pin = null;
				}) ?? null;
	}

	/** Moves everyone past a write, ahead of any message about it. Text written at either end of a
	 *  selection stays outside it, and a caret goes after text written at it. */
	function follow(changes: Parameters<typeof mapPos>[1]): void {
		let selected = false;
		for (const person of people.values()) {
			const way = Math.sign(person.head - person.anchor);
			person.anchor = mapPos(person.anchor, changes, way < 0 ? -1 : 1);
			person.head = mapPos(person.head, changes, way > 0 ? -1 : 1);
			if (way === 0) continue;
			selected = true;
			person.pin?.move(person.head);
		}
		if (selected) editor?.repaint();
	}

	/** Turns a name to the caret's left where it would run past the editor's right edge. */
	function keepNamesInside(): () => void {
		const view = editor!.view;
		const right = editor!.element.getBoundingClientRect().left + editor!.element.clientWidth;
		const turns = [...people.values()].map(({ caret, flag, head }) => {
			const left = view.caretBoxAt(head)?.left ?? 0;
			return { caret, turned: left + flag.offsetWidth + 8 > right };
		});
		return () => turns.forEach(({ caret, turned }) => caret.toggleAttribute('data-turned', turned));
	}

	const plugin = definePlugin({
		name: 'presence',
		version: '1.0.0',
		editor: '*',
		contributes: () => ({
			paint: (block) => [...people.values()].flatMap((person) => tint(block, person)),
			setup(mounted) {
				editor = mounted;
				people.forEach(place);
				mounted.on('edit', ({ changes }) => follow(changes));
				mounted.on('load', () => {
					// Everyone's place was in the old text; their next message says where they are now.
					for (const person of people.values()) person.anchor = person.head;
				});
				mounted.view.track(keepNamesInside);
				// The line takes no pointer, so a click lands in the text under it: nearness is read here.
				const near = (e: PointerEvent) => {
					for (const { caret } of people.values()) {
						const box = caret.getBoundingClientRect();
						const beside = Math.abs(e.clientX - box.left) < 7;
						const level = e.clientY > box.top - 2 && e.clientY < box.bottom + 2;
						caret.toggleAttribute('data-near', beside && level);
					}
				};
				const away = () => {
					for (const { caret } of people.values()) caret.removeAttribute('data-near');
				};
				const root = mounted.element;
				root.addEventListener('pointermove', near);
				root.addEventListener('pointerleave', away);
				return () => {
					root.removeEventListener('pointermove', near);
					root.removeEventListener('pointerleave', away);
					editor = null;
				};
			}
		})
	});

	return {
		plugin,
		show(peer, writing = false) {
			const person = people.get(peer.id) ?? drawPerson();
			people.set(peer.id, person);
			const tinted = person.anchor !== person.head || peer.anchor !== peer.head;
			Object.assign(person, peer);
			person.caret.dataset.user = peer.id;
			person.caret.style.setProperty('--person', peer.color);
			person.flag.textContent = peer.name;
			place(person);
			if (tinted) editor?.repaint();
			if (writing) sayName(person);
		},
		leave(id) {
			const person = people.get(id);
			people.delete(id);
			person?.pin?.off();
			if (person && person.anchor !== person.head) editor?.repaint();
		}
	};
}

// ── One person ───────────────────────────────────────────────────────────────

interface Person {
	id: string;
	color: string;
	anchor: number;
	head: number;
	readonly caret: HTMLElement;
	readonly flag: HTMLElement;
	pin: Pin | null;
	saying: Animation | null;
}

function drawPerson(): Person {
	const caret = document.createElement('div');
	caret.className = 'presence-caret';
	caret.setAttribute('aria-hidden', 'true');
	const flag = document.createElement('span');
	flag.className = 'presence-name';
	caret.append(flag);
	return { id: '', color: '', anchor: 0, head: 0, caret, flag, pin: null, saying: null };
}

/** Shows the name now and lets it go a moment after the last letter. Said again while it shows, it
 *  stays as it is, so a burst of typing never flickers. */
function sayName(person: Person): void {
	const shows = person.saying?.playState === 'running';
	person.saying?.cancel();
	person.saying = person.flag.animate(
		[
			{ opacity: shows ? 1 : 0 },
			{ opacity: 1, offset: 0.06 },
			{ opacity: 1, offset: 0.88 },
			{ opacity: 0 }
		],
		{ duration: 2000, easing: 'ease-out' }
	);
}

/** What `person` has selected of `block`, a mark a line, since a mark ends with its line. */
function tint(block: Block, { id, color, anchor, head }: Person): Paint[] {
	const from = Math.max(block.from, Math.min(anchor, head));
	const to = Math.min(block.to, Math.max(anchor, head));
	const marks: Paint[] = [];
	let at = 0;
	for (const line of from < to ? block.text.split('\n') : []) {
		const start = Math.max(from, block.byteAt(at) ?? to);
		const end = Math.min(to, block.byteAt(at + line.length) ?? to);
		if (start < end)
			marks.push({
				type: 'mark',
				from: start,
				to: end,
				class: 'presence-selection',
				attrs: { style: `--person: ${color}`, 'data-user': id }
			});
		at += line.length + 1;
	}
	return marks;
}
