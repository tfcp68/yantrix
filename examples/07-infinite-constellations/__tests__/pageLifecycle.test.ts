// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SAVEGAME_KEY } from '../src/runtime/storage';

const html = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../index.html'), 'utf8');

beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal('localStorage', jsdom.window.localStorage);
	document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
});

afterEach(() => {
	window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
	vi.restoreAllMocks();
	localStorage.clear();
	vi.unstubAllGlobals();
});

async function openPage() {
	const runtime = await import('../src/runtime/createGameApplication');
	const startup = vi.spyOn(runtime, 'createGameApplication');
	await import('../src/index');
	expect(startup).toHaveBeenCalledOnce();
	return startup.mock.results[0]!.value;
}

it('keeps the board and pan controls live across a cached pagehide and disposes on permanent unload', async () => {
	const app = await openPage();
	const turn = document.getElementById('turnNumber')!;
	const committed = new Promise<void>((resolve) => {
		const unsubscribe = app.store.subscribe(() => {
			unsubscribe();
			resolve();
		});
	});
	document.querySelector<HTMLButtonElement>('[aria-label="0:0"]')!.click();
	await committed;
	expect(turn.textContent).toBe('1');
	expect(localStorage.getItem(SAVEGAME_KEY)).toBeNull();

	const dispose = vi.spyOn(app, 'dispose');
	window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
	await Promise.resolve();
	expect(JSON.parse(localStorage.getItem(SAVEGAME_KEY) ?? 'null')).toMatchObject({
		data: { turn: 1, board: { '0:0': 'aurora' } },
	});
	expect(app.persistence.isRunning()).toBe(false);
	expect(dispose).not.toHaveBeenCalled();
	window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
	expect(app.persistence.isRunning()).toBe(true);

	const pan = document.querySelector<HTMLButtonElement>('[data-pan="1,0"]')!;
	const camera = document.getElementById('cameraPosition')!;
	pan.click();
	expect(camera.textContent).toBe('3:0');
	document.querySelector<HTMLButtonElement>('[aria-label="1:0"]')!.click();
	await vi.waitFor(() => expect(turn.textContent).toBe('2'));
	await app.persistence.whenIdle();
	expect(JSON.parse(localStorage.getItem(SAVEGAME_KEY) ?? 'null')).toMatchObject({
		data: { turn: 2, board: { '0:0': 'aurora', '1:0': 'umbra' } },
	});

	window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
	expect(dispose).toHaveBeenCalledOnce();
	await dispose.mock.results[0]!.value;
	expect(app.persistence.isRunning()).toBe(false);
	pan.click();
	expect(camera.textContent).toBe('3:0');
});

it.each([
	{ kind: 'cached', persisted: true },
	{ kind: 'permanent', persisted: false },
])('honors a $kind pagehide that arrives during hydration', async ({ persisted }) => {
	const storage = await import('../src/runtime/storage');
	let finishLoad!: (value: null) => void;
	const load = vi.fn(() => new Promise<null>((resolve) => {
		finishLoad = resolve;
	}));
	vi.spyOn(storage, 'createBrowserGameStorage').mockReturnValue({
		storage: { id: 'slow', load, save: vi.fn(), clear: vi.fn() },
		persistent: true,
	});
	const opening = openPage();
	await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
	window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted }));
	finishLoad(null);
	const app = await opening;
	await vi.waitFor(() => expect(app.persistence.isRunning()).toBe(false));
	window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
	expect(app.persistence.isRunning()).toBe(persisted);
	expect(document.getElementById('board')!.children).toHaveLength(persisted ? 225 : 0);
});
