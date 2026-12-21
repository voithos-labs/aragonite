// The Android rows' Gboard taps: one the page heard nothing from is tapped once more and logged,
// one it heard never is, and a second unheard tap in a row run fails the row as the device's.
// Miss-analysis: the driver tapped and moved on, so a tap the device lost read as the editor's.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Point = { x: number; y: number };
type Row = { name: string; retaps: { key: string }[]; slowestMs: number; lost: string | null };
type Ctx = { row: Row; page: { evaluate(expression: string): Promise<unknown> }; device: object };
type GuardModule = {
	SETTLE_MS: number;
	rowRun(name: string): Row;
	tapGboard(ctx: Ctx, key: string, point: Point): Promise<void>;
};

let guard: GuardModule;
beforeAll(async () => {
	guard = await import(
		/* @vite-ignore */ pathToFileURL(path.resolve('scripts/mobile/android-device.mjs')).href
	);
});

const ROW = 'types a word through Gboard';
const WORD = ' hello ';
const label = (ch: string) => (ch === ' ' ? 'Space' : ch);

// Gboard's keys a pixel apart and a page typing what each key `writes`, `heardAfterMs` after its
// tap; by 0-based ordinal, `lost` taps never reach it and `late` ones only when the log is read.
function fakePhone({
	lost = [] as number[],
	late = [] as number[],
	heardAfterMs = 50,
	writes = (ch: string) => ch
}) {
	const keys = [...new Set(WORD)];
	let heard = 0;
	let text = '';
	const taps: string[] = [];
	const lands = (ch: string) => {
		heard++;
		text += writes(ch);
	};
	const waiting: string[] = [];
	const device = {
		tap(x: number) {
			const ch = keys[x];
			const ordinal = taps.push(ch) - 1;
			if (late.includes(ordinal)) waiting.push(ch);
			else if (!lost.includes(ordinal)) setTimeout(() => lands(ch), heardAfterMs);
		},
		imeShown: () => true,
		gboardMode: () => 'currentPrimeKeyboardType:SOFT',
		adb: (...args: string[]) => {
			if (args[0] !== 'logcat') return 'mCurrentFocus=Window{1 com.android.chrome}\n';
			waiting.splice(0).forEach(lands);
			return 'I InputDispatcher: Dropping event because there is no touchable window\n';
		}
	};
	const page = { evaluate: async () => heard };
	return {
		device,
		page,
		point: (ch: string) => ({ x: keys.indexOf(ch), y: 0 }),
		taps,
		text: () => text
	};
}

async function typeWord(phone: ReturnType<typeof fakePhone>, row: Row) {
	const ctx = { row, page: phone.page, device: phone.device };
	for (const ch of WORD) await guard.tapGboard(ctx, label(ch), phone.point(ch));
}

// Runs `work` under fake timers to its end, settled either way.
async function settle(work: Promise<void>) {
	const outcome = work.then(
		() => null,
		(error: Error) => error
	);
	await vi.runAllTimersAsync();
	return outcome;
}

describe("the Android rows' Gboard taps", () => {
	let log: MockInstance<typeof console.log>;
	beforeEach(() => {
		vi.useFakeTimers();
		log = vi.spyOn(console, 'log').mockImplementation(() => {});
	});
	afterEach(() => {
		vi.useRealTimers();
		log.mockRestore();
	});

	it('taps once more a tap the page never heard, logs its row and key, and the word lands whole', async () => {
		const phone = fakePhone({ lost: [5] });
		const row = guard.rowRun(ROW);
		expect(await settle(typeWord(phone, row))).toBeNull();
		expect(phone.text()).toBe(WORD);
		expect(phone.taps).toEqual([...' hello', 'o', ' ']);
		expect(row.retaps.map((retap) => retap.key)).toEqual(['o']);
		const lines = log.mock.calls.map((call) => String(call[0]));
		expect(lines.filter((line) => line.includes(`row "${ROW}", key "o"`))).toHaveLength(1);
		expect(lines.join('\n')).toContain('Dropping event because there is no touchable window');
	});

	it('never taps again a tap the page heard, even when the bytes come out wrong', async () => {
		const phone = fakePhone({ writes: (ch) => ch.repeat(2) });
		const row = guard.rowRun(ROW);
		expect(await settle(typeWord(phone, row))).toBeNull();
		expect(phone.taps).toEqual([...WORD]);
		expect([row.retaps, row.lost]).toEqual([[], null]);
		expect(phone.text()).not.toBe(WORD);
	});

	for (const [shape, lost, taps, keys] of [
		['the same tap twice', [5, 6], [...' hello', 'o'], '"o", then from "o"'],
		['two taps in one run', [1, 4], [' ', 'h', 'h', 'e', 'l'], '"h", then from "l"']
	] as const) {
		it(`fails the row as the device's when the page heard nothing from ${shape}`, async () => {
			const phone = fakePhone({ lost: [...lost] });
			const row = guard.rowRun(ROW);
			const error = await settle(typeWord(phone, row));
			expect(error?.message).toContain('the device dropped two Gboard taps in one run');
			expect(row.lost).toContain(keys);
			expect(phone.taps).toEqual([...taps]);
		});
	}

	it('takes an event late inside the window as heard, never as a drop', async () => {
		const { SETTLE_MS } = guard;
		const phone = fakePhone({ heardAfterMs: SETTLE_MS - 100 });
		const row = guard.rowRun(ROW);
		expect(await settle(typeWord(phone, row))).toBeNull();
		expect([phone.taps, row.retaps, phone.text()]).toEqual([[...WORD], [], WORD]);
		expect(row.slowestMs).toBeGreaterThanOrEqual(SETTLE_MS - 100);
	});

	// Miss-analysis: the late-event row's event landed inside the window, so none landed past it.
	it('never taps again a tap the page heard only while the device was read', async () => {
		const phone = fakePhone({ late: [5] });
		const row = guard.rowRun(ROW);
		expect(await settle(typeWord(phone, row))).toBeNull();
		expect([phone.taps, row.retaps, row.lost, phone.text()]).toEqual([[...WORD], [], null, WORD]);
		expect(row.slowestMs).toBeGreaterThanOrEqual(guard.SETTLE_MS);
	});

	// A function that finds Gboard's keys taps or holds them only through the guard.
	it('every Gboard touch in the rows goes through the guard', () => {
		const rows = readFileSync('scripts/mobile/android-rows.mjs', 'utf8');
		const chunks = rows.split(/\n(?=(?:export )?(?:async )?(?:function|const) )/);
		const readsKeys = chunks.filter((chunk) => /gboardKeys\(|gboardScreen\(/.test(chunk));
		expect(readsKeys.length).toBeGreaterThanOrEqual(3);
		const bypass = readsKeys.filter((chunk) => /device\.(tap|swipe)\(|'input'/.test(chunk));
		expect(bypass.map((chunk) => chunk.split('\n')[0])).toEqual([]);
	});
});
