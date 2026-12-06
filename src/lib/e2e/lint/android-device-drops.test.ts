// The Android runner when the emulator's adb connection drops: a page call in flight fails rather
// than hanging, and a row reruns once per drop, never for a failure of its own.
// Miss-analysis: the runner only ever ran against a healthy emulator, so a socket closing under a
// page call showed up as a rare exit 13 in CI.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Page = { evaluate(expression: string): Promise<unknown>; readonly closed: boolean };
type Ctx = { page: unknown; device: { dropped(): string | null; reattach(): Promise<unknown> } };
type DeviceModule = {
	openPage(url: string): Promise<Page>;
	retryOnDrop(
		attempt: () => Promise<unknown>,
		ctx: Ctx
	): Promise<{ outcome: unknown; drops: string[] }>;
};

const device = (): Promise<DeviceModule> =>
	import(/* @vite-ignore */ pathToFileURL(path.resolve('scripts/mobile/android-device.mjs')).href);

// A debugging socket that accepts the handshake, then closes at the first call, as a dropped adb
// port forward does.
async function socketThatDrops(): Promise<string> {
	const server = createServer();
	server.on('upgrade', (req, socket) => {
		const accept = createHash('sha1')
			.update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
			.digest('base64');
		socket.write(
			`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
		);
		socket.once('data', () => {
			socket.destroy();
			server.close();
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	return `ws://127.0.0.1:${(server.address() as AddressInfo).port}/devtools/page/1`;
}

// A device whose connection drops during the runs `drops` marks true.
function fakeDevice(drops: boolean[], comesBack = true) {
	let runs = 0;
	let drop: string | null = null;
	const ctx: Ctx = {
		page: 'first page',
		device: {
			dropped: () => drop,
			reattach: async () => {
				if (!comesBack) throw new Error('never came back');
				drop = null;
				return `page after run ${runs}`;
			}
		}
	};
	const attempt = async () => {
		if (drops[runs++]) drop = `drop in run ${runs}`;
		return { reasons: ['a failure of its own'] };
	};
	return { ctx, attempt, runs: () => runs };
}

describe('the Android runner through a device drop', () => {
	it('fails a page call in flight when the socket closes, and every call after', async () => {
		const page = await (await device()).openPage(await socketThatDrops());
		await expect(page.evaluate('1 + 1')).rejects.toThrow('the page connection closed');
		expect(page.closed).toBe(true);
		await expect(page.evaluate('2')).rejects.toThrow('the page connection closed');
	});

	it('runs a failing row once while the device stays up', async () => {
		const fake = fakeDevice([false]);
		const { outcome, drops } = await (await device()).retryOnDrop(fake.attempt, fake.ctx);
		expect([fake.runs(), drops]).toEqual([1, []]);
		expect(outcome).toEqual({ reasons: ['a failure of its own'] });
	});

	it('reruns a row the device dropped during, on the re-attached page', async () => {
		const fake = fakeDevice([true, false]);
		const { drops } = await (await device()).retryOnDrop(fake.attempt, fake.ctx);
		expect([fake.runs(), drops, fake.ctx.page]).toEqual([2, ['drop in run 1'], 'page after run 1']);
	});

	it('stops after a second drop of the same row', async () => {
		const fake = fakeDevice([true, true, false]);
		const { drops } = await (await device()).retryOnDrop(fake.attempt, fake.ctx);
		expect([fake.runs(), drops]).toEqual([2, ['drop in run 1', 'drop in run 2']]);
	});

	it('rejects when the device never comes back', async () => {
		const fake = fakeDevice([true], false);
		await expect((await device()).retryOnDrop(fake.attempt, fake.ctx)).rejects.toThrow(
			'never came back'
		);
	});
});
