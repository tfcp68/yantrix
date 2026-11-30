import { TVersionedStorageEnvelope } from '@yantrix/core';
import { InMemoryStorageAdapter } from '@yantrix/storage';
import { describe, expect, it, vi } from 'vitest';

import { createGameApplication } from '../src/runtime/createGameApplication';
import { createVersionedGameStorage } from '../src/runtime/storage';

describe('infinite Constellations runtime vertical slice', () => {
	it('runs Source -> generated FSM -> emitted Effect -> Model -> Destination', async () => {
		const render = vi.fn();
		const storage = createVersionedGameStorage(
			new InMemoryStorageAdapter<TVersionedStorageEnvelope>({ id: 'game' }),
		);
		const app = await createGameApplication({ storage, render });
		const commits = vi.fn();
		app.store.subscribe(commits);

		app.commands.place(-40, 90);
		await app.flushCommands();

		expect(app.store.get().board['-40:90']).toBe('aurora');
		expect(commits).toHaveBeenCalledOnce();
		expect(render).toHaveBeenCalledOnce();
		expect(render).toHaveBeenLastCalledWith(app.store.get());
		await app.dispose();
	});

	it('commits multiple queued commands once per Effect batch', async () => {
		const storage = createVersionedGameStorage(
			new InMemoryStorageAdapter<TVersionedStorageEnvelope>({ id: 'game' }),
		);
		const app = await createGameApplication({ storage });
		const commits = vi.fn();
		app.store.subscribe(commits);

		app.commands.place(0, 0);
		app.commands.place(1, 0);
		await app.flushCommands();

		expect(app.store.get().board).toEqual({ '0:0': 'aurora', '1:0': 'umbra' });
		expect(commits).toHaveBeenCalledOnce();
		await app.dispose();
	});

	it.each(['queued', 'flushing'])('finishes %s placements and saves them on disposal', async (state) => {
		const storage = createVersionedGameStorage(
			new InMemoryStorageAdapter<TVersionedStorageEnvelope>({ id: 'game' }),
		);
		const app = await createGameApplication({ storage });
		const emit = app.commands.eventEmitter.bind(app.commands);
		// Simulate the per-tick drain limit with two commands.
		vi.spyOn(app.commands, 'eventEmitter').mockImplementation(function* () {
			const first = emit().next();
			if (!first.done) yield first.value;
		});
		app.commands.place(3, 4);
		app.commands.place(4, 4);
		const flush = state === 'flushing' ? app.flushCommands() : Promise.resolve();
		const dispose = app.dispose();
		expect(() => app.commands.reset()).toThrow('not accepting commands');
		await Promise.all([flush, dispose, app.dispose()]);

		expect(app.store.get().turn).toBe(2);
		expect(await storage.load()).toMatchObject({ board: { '3:4': 'aurora', '4:4': 'umbra' }, turn: 2 });
		expect(app.commands.isActive()).toBe(false);
		expect(app.persistence.isRunning()).toBe(false);
	});

	it('closes the runtime and saves a committed move after a subscriber fails during disposal', async () => {
		const storage = createVersionedGameStorage(
			new InMemoryStorageAdapter<TVersionedStorageEnvelope>({ id: 'game' }),
		);
		const app = await createGameApplication({ storage });
		app.store.subscribe(() => {
			throw new Error('subscriber failed');
		});
		app.commands.place(2, 1);

		await expect(app.dispose()).rejects.toBeInstanceOf(AggregateError);
		expect(await storage.load()).toMatchObject({ board: { '2:1': 'aurora' }, turn: 1 });
		expect(app.loop.getBus().isRunning()).toBe(false);
		expect(app.persistence.isRunning()).toBe(false);
	});

	it('keeps invalid gameplay commands as end-to-end no-ops', async () => {
		const render = vi.fn();
		const app = await createGameApplication({
			storage: createVersionedGameStorage(
				new InMemoryStorageAdapter<TVersionedStorageEnvelope>({ id: 'game' }),
			),
			render,
		});
		app.commands.place(0, 0);
		await app.flushCommands();
		const placed = app.store.get();
		render.mockClear();

		app.commands.place(0, 0);
		await app.flushCommands();

		expect(app.store.get()).toBe(placed);
		expect(render).not.toHaveBeenCalled();
		await app.dispose();
	});

	it('runs the generated Nova and Reset Effects through the same Slice', async () => {
		const raw = new InMemoryStorageAdapter<TVersionedStorageEnvelope>({
			id: 'game',
			initialSnapshot: {
				version: 2,
				data: {
					board: { '0:0': 'aurora', '1:1': 'umbra' },
					currentPlayer: 'aurora',
					scores: { aurora: 1, umbra: 0 },
					nova: { aurora: 1, umbra: 0 },
					turn: 8,
				},
			},
		});
		const app = await createGameApplication({ storage: createVersionedGameStorage(raw) });

		app.commands.nova(1, 1);
		await app.flushCommands();
		expect(app.store.get().board).toEqual({ '0:0': 'aurora' });
		expect(app.store.get().nova.aurora).toBe(0);

		app.commands.reset();
		await app.flushCommands();
		expect(app.store.get()).toEqual(expect.objectContaining({
			board: {},
			scores: { aurora: 0, umbra: 0 },
			turn: 0,
		}));
		await app.dispose();
	});
});
