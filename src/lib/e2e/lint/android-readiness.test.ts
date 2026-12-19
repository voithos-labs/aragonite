// The Android runner's waits before a tap (the device online and booted, Gboard's keys listed and
// still) and the evidence its shell script keeps. Miss-analysis: each tapper and the script kept
// their own wait, and neither the waits nor the script's ways out ever ran without a device, so a
// key tapped too early or a log never kept showed up only in CI.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Keys = Map<string, { x: number; y: number }>;
type DeviceModule = {
	keysSettled(previous: Keys | null, keys: Keys, needed: string[]): boolean;
	waitForDevice(adb: (...args: string[]) => string): Promise<void>;
	settleKeyboard(read: () => { keys: Keys }, needed: string[]): { keys?: Keys; why?: string };
};

const device = (): Promise<DeviceModule> =>
	import(/* @vite-ignore */ pathToFileURL(path.resolve('scripts/mobile/android-device.mjs')).href);

const keys = (entries: [string, number, number][]): Keys =>
	new Map(entries.map(([key, x, y]) => [key, { x, y }]));
const KEYBOARD = keys([
	['h', 600, 1900],
	['o', 860, 1750],
	[' ', 540, 2200]
]);

describe('Gboard reads settled', () => {
	it('when two dumps list every needed key at the same spots', async () => {
		const { keysSettled } = await device();
		expect(
			keysSettled(KEYBOARD, keys([...KEYBOARD].map(([k, at]) => [k, at.x, at.y])), ['h', ' '])
		).toBe(true);
	});

	it('never on the first dump', async () => {
		expect((await device()).keysSettled(null, KEYBOARD, ['h'])).toBe(false);
	});

	it('not while a key still moves, or a row has yet to be listed', async () => {
		const { keysSettled } = await device();
		const sliding = keys([
			['h', 600, 2000],
			['o', 860, 1850],
			[' ', 540, 2300]
		]);
		expect(keysSettled(sliding, KEYBOARD, ['h'])).toBe(false);
		const topRowsOnly = keys([['o', 860, 1750]]);
		expect(keysSettled(topRowsOnly, KEYBOARD, ['o'])).toBe(false);
	});

	it('not when a needed key is missing from both dumps', async () => {
		expect((await device()).keysSettled(KEYBOARD, KEYBOARD, ['q'])).toBe(false);
	});
});

describe('the wait for a settled Gboard', () => {
	// Reads `dumps` in turn, then the last one for ever; counts the reads.
	function reader(...dumps: Keys[]) {
		let reads = 0;
		const read = () => ({ keys: dumps[Math.min(reads++, dumps.length - 1)] });
		return { read, reads: () => reads };
	}

	it('gives the second of two dumps that agree', async () => {
		const dumps = reader(new Map(), KEYBOARD, KEYBOARD);
		const keyboard = (await device()).settleKeyboard(dumps.read, ['h']);
		expect(keyboard.keys).toBe(KEYBOARD);
		expect(dumps.reads()).toBe(3);
	});

	it.each<[string, Keys[], string[], string]>([
		['a keyboard that never shows', [new Map()], ['h'], 'Gboard showed no keys'],
		['a needed key never listed', [KEYBOARD], ['h', 'q', 'q'], 'Gboard listed no "q" key'],
		[
			'keys that never hold still',
			Array.from({ length: 12 }, (_, i) => keys([['h', 600, 1900 + i]])),
			['h'],
			"Gboard's keys never held still"
		]
	])('fails on %s, saying so, within twelve dumps', async (_label, dumps, needed, why) => {
		const read = reader(...dumps);
		expect((await device()).settleKeyboard(read.read, needed).why).toBe(why);
		expect(read.reads()).toBeLessThanOrEqual(12);
	});
});

describe('the device wait', () => {
	afterEach(() => vi.useRealTimers());

	// A fake adb that reads offline, then online but still booting, then booted.
	function fakeAdb() {
		const calls: string[] = [];
		let reads = 0;
		const adb = (...args: string[]) => {
			calls.push(args.join(' '));
			if (args[0] === 'get-state') {
				if (++reads === 1) throw new Error('error: device offline');
				return 'device\n';
			}
			if (args.includes('sys.boot_completed')) return reads >= 3 ? '1\n' : '\n';
			return '';
		};
		return { adb, calls };
	}

	it('returns only once the device is online and has finished booting', async () => {
		vi.useFakeTimers();
		const fake = fakeAdb();
		let done = false;
		const waited = (await device()).waitForDevice(fake.adb).then(() => (done = true));
		await vi.advanceTimersByTimeAsync(3000);
		expect(done).toBe(false);
		await vi.advanceTimersByTimeAsync(3000);
		await waited;
		expect(fake.calls.filter((call) => call === 'get-state')).toHaveLength(3);
	});

	it('kicks a connection only while it reads offline', async () => {
		vi.useFakeTimers();
		const offline = fakeAdb();
		const waited = (await device()).waitForDevice((...args) => {
			if (args[0] === 'get-state') throw new Error('error: device offline');
			return offline.adb(...args);
		});
		const failed = expect(waited).rejects.toThrow('no booted device online');
		await vi.advanceTimersByTimeAsync(60 * 3000);
		await failed;
		expect(offline.calls.filter((call) => call === 'reconnect offline')).toHaveLength(60);
		const booted = fakeAdb();
		const ok = (await device()).waitForDevice(booted.adb);
		await vi.advanceTimersByTimeAsync(6000);
		await ok;
		// One read offline, then online but booting, which is no reason to kick.
		expect(booted.calls.filter((call) => call === 'reconnect offline')).toHaveLength(1);
	});
});

// The script runs on the Linux runner only, beside coreutils' `timeout`.
describe.skipIf(process.platform !== 'linux')('android.sh', () => {
	// Runs the script with a `node` whose device wait exits `waited` and whose rows exit `rows`, and
	// an adb that answers everything.
	function runScript(waited: number, rows: number) {
		const dir = mkdtempSync(path.join(tmpdir(), 'android-sh-'));
		const bin = path.join(dir, 'bin');
		const out = path.join(dir, 'out');
		mkdirSync(bin);
		const node = `case "$1" in --input-type=module) exit ${waited};; *) exit ${rows};; esac`;
		for (const [name, body] of [
			['node', node],
			['adb', 'echo adb "$@"']
		]) {
			writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
			chmodSync(path.join(bin, name), 0o755);
		}
		const run = spawnSync('bash', ['scripts/mobile/android.sh', out], {
			env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
			timeout: 60_000
		});
		const kept = ['final.png', 'logcat.txt'].filter((file) => existsSync(path.join(out, file)));
		return { status: run.status, kept };
	}

	it.each([
		['the device never comes up', 1, 0, 1],
		['the rows fail', 0, 3, 3]
	])('keeps the last screen and the device log when %s', (_label, waited, rows, status) => {
		expect(runScript(waited, rows)).toEqual({ status, kept: ['final.png', 'logcat.txt'] });
	});
});
