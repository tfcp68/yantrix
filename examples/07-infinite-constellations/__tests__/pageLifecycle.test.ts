// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const html = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../index.html'), 'utf8');

beforeEach(() => {
	vi.resetModules();
	document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
});

afterEach(() => {
	window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
	vi.restoreAllMocks();
	localStorage.clear();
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
	document.querySelector<HTMLButtonElement>('[aria-label="0:0"]')!.click();
	await vi.waitFor(() => expect(turn.textContent).toBe('1'));

	const sync = vi.spyOn(app.persistence, 'requestSync');
	const dispose = vi.spyOn(app, 'dispose');
	window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
	expect(sync).toHaveBeenCalledOnce();
	expect(dispose).not.toHaveBeenCalled();
	window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));

	const pan = document.querySelector<HTMLButtonElement>('[data-pan="1,0"]')!;
	const camera = document.getElementById('cameraPosition')!;
	pan.click();
	expect(camera.textContent).toBe('3:0');
	document.querySelector<HTMLButtonElement>('[aria-label="1:0"]')!.click();
	await vi.waitFor(() => expect(turn.textContent).toBe('2'));

	window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
	expect(dispose).toHaveBeenCalledOnce();
	await dispose.mock.results[0]!.value;
	expect(app.persistence.isRunning()).toBe(false);
	pan.click();
	expect(camera.textContent).toBe('3:0');
});

it('disposes an application that finishes hydrating after permanent unload', async () => {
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
	window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
	finishLoad(null);
	const app = await opening;
	await vi.waitFor(() => expect(app.persistence.isRunning()).toBe(false));
	expect(document.getElementById('board')!.children).toHaveLength(0);
});
