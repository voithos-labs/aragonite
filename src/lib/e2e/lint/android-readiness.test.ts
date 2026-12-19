// The Android runner's two waits before a tap: the device online and booted, and Gboard's keys
// listed and still. Miss-analysis: each Gboard tapper and the shell script kept its own wait, and
// none of them was ever run without a device, so a copy that tapped a keyboard still settling
// showed up only as a rare lost key in CI.
import { afterEach, describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Keys = Map<string, { x: number; y: number }>;
type DeviceModule = {
	keysSettled(previous: Keys | null, keys: Keys, needed: string[]): boolean;
	waitForDevice(adb: (...args: string[]) => string): Promise<void>;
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
		const fake = fakeAdb();
		const waited = (await device()).waitForDevice((...args) => {
			if (args[0] === 'get-state') throw new Error('error: device offline');
			return fake.adb(...args);
		});
		const failed = expect(waited).rejects.toThrow('no booted device online');
		await vi.advanceTimersByTimeAsync(60 * 3000);
		await failed;
		const booted = fakeAdb();
		const ok = (await device()).waitForDevice(booted.adb);
		await vi.advanceTimersByTimeAsync(6000);
		await ok;
		expect(booted.calls).not.toContain('reconnect offline');
	});
});
