import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	AbstractBaseClass,
	CoreLoop,
	createDataDestinationAdapter,
	createEventBus,
	createModelFunctions,
	EffectScheduler,
	EventDictionary,
	hydrateModel,
	ModelStore,
	NamedDataDestination,
	StorageSyncLoop,
	TAutomataEventMetaType,
	TEventBusOrder,
	TStorageBinding,
} from '@yantrix/core';
import { IKeyValueStorage, LocalStorageAdapter } from '@yantrix/storage';
import { describe, expect, it, vi } from 'vitest';
import * as CatalogModule from './fixtures/generated/applicationRestart/Catalog';
import * as LoanDeskModule from './fixtures/generated/applicationRestart/LoanDesk';
import { generateGuideDiagrams } from './fixtures/guideDiagrams';

interface ILedger {
	available: number;
	loans: readonly string[];
}

interface ILibraryModel {
	ledger: ILedger;
	session: string;
}

const heartbeat = EventDictionary.resolveEvent('libraryHeartbeat');
type TEvent = CatalogModule.TCatalogEvent | LoanDeskModule.TLoanDeskEvent | typeof heartbeat;
type TMeta = CatalogModule.TCatalogEventMeta & LoanDeskModule.TLoanDeskEventMeta & Record<typeof heartbeat, null>;
const LibraryBus = createEventBus<TEvent, TMeta>()(AbstractBaseClass);
type TReceipt = { event: TEvent | null; snapshot: ILibraryModel };
const LibraryDestination = createDataDestinationAdapter<TEvent, TMeta, ILibraryModel, TReceipt, void>()(
	NamedDataDestination<TReceipt, void>,
);

describe('library checkout across an application restart', async () => {
	const directory = fileURLToPath(new URL('./fixtures/generated/applicationRestart/', import.meta.url));
	fs.mkdirSync(directory, { recursive: true });
	await generateGuideDiagrams(directory, 'examples/1100_library_checkout.md', ['Catalog', 'LoanDesk']);
	const catalog: typeof CatalogModule = await import(path.join(directory, 'Catalog.ts'));
	const desk: typeof LoanDeskModule = await import(path.join(directory, 'LoanDesk.ts'));
	const events = { ...catalog.eventDictionary, ...desk.eventDictionary, heartbeat };

	async function startLibrary(order: TEventBusOrder, backend: IKeyValueStorage, session: string) {
		const storage = new LocalStorageAdapter<ILedger>({ id: 'library', storage: backend });
		const binding: TStorageBinding<ILibraryModel, ILedger> = {
			storage,
			select: model => model.ledger,
			hydrate: (model, ledger) => ({ ...model, ledger }),
		};
		const initial: ILibraryModel = { session, ledger: { available: 1, loans: [] } };
		const hydration = await hydrateModel(initial, [binding]);
		expect(hydration.failures).toEqual([]);
		const store = new ModelStore(hydration.model);
		const bus = new LibraryBus(order);
		const scheduler = new EffectScheduler<ILibraryModel, TEvent, TMeta>({ store });
		const loop = new CoreLoop({ bus, effectScheduler: scheduler });
		const sync = new StorageSyncLoop({ store, bindings: [binding], session: hydration.session });

		const fx = createModelFunctions<ILibraryModel, TEvent, TMeta>();
		const stock = fx.forEvent<typeof events.stockChanged>();
		const catalogSlice = catalog.createCatalogSlice<ILibraryModel, TMeta>({
			stockChanged: stock.transformer(
				model => model.ledger.available,
				(model, available) => ({ ...model, ledger: { ...model.ledger, available } }),
				({ meta }, current) => typeof meta?.available === 'number' ? meta.available : current,
			),
		});
		const loanDeskSlice = desk.createLoanDeskSlice<ILibraryModel, TMeta>({
			loanApproved: ({ meta }, model) => {
				const member = meta?.memberId;
				if (typeof member !== 'string') return model;
				return { ...model, ledger: { ...model.ledger, loans: [...model.ledger.loans, member] } };
			},
		});
		// Seed the `FSM`'s local stock before accepting the single external checkout.
		catalogSlice.restoreState('Catalog', {
			state: catalog.statesDictionary.Ready,
			context: { available: store.get().ledger.available },
		});
		const catalogHandler = vi.spyOn(catalogSlice.getMachines().Catalog!.eventAdapter!, 'handleEvent');
		const deskHandler = vi.spyOn(loanDeskSlice.getMachines().LoanDesk!.eventAdapter!, 'handleEvent');
		const delivered: TAutomataEventMetaType<TEvent, TMeta>[] = [];
		for (const id of Object.values(events)) {
			bus.subscribe(id, (event) => {
				delivered.push(event);
				return { ...event, task_id: 'observe', result: null };
			});
		}

		const commit = vi.spyOn(store, 'commit');
		const receive = vi.fn(async (_packet: TReceipt) => {});
		const destination = new LibraryDestination({ id: 'receipts', resolver: receive });
		destination.createTrigger([events.stockChanged, events.loanApproved], ({ event }, snapshot) =>
			snapshot ? { event, snapshot } : null);
		loop.registerSlice(catalogSlice)
			.registerSlice(loanDeskSlice)
			.registerDestination(destination)
			.start();
		sync.start();
		async function stop() {
			await loop.whenIdle();
			loop.unregisterSlice(catalogSlice.id)
				.unregisterSlice(loanDeskSlice.id)
				.stop();
			await sync.stop(true);
		}
		return { bus, store, loop, sync, storage, catalogHandler, deskHandler, delivered, commit, receive, stop };
	}

	it.each(['fifo', 'lifo'] as const)('delivers the cascade, persists the projection and restores it in %s order', async (order) => {
		const bytes = new Map<string, string>();
		const backend = {
			getItem: vi.fn((key: string) => bytes.get(key) ?? null),
			setItem: vi.fn((key: string, value: string) => { bytes.set(key, value); }),
			removeItem: vi.fn((key: string) => { bytes.delete(key); }),
		};
		const checkout = { event: events.checkoutRequested, meta: { memberId: 'A' } };
		const request = { event: events.copyRequested, meta: { memberId: 'A' } };
		const checkedOut = { event: events.copyCheckedOut, meta: { memberId: 'A' } };
		const stock = { event: events.stockChanged, meta: { available: 0, memberId: 'A' } };
		const approved = { event: events.loanApproved, meta: { memberId: 'A' } };
		const ledger = { available: 0, loans: ['A'] };

		const first = await startLibrary(order, backend, 'first');
		try {
			expect(backend.getItem.mock.calls).toEqual([['library']]);
			expect(backend.setItem).not.toHaveBeenCalled();
			first.bus.dispatch(checkout);
			await first.loop.whenIdle();
			expect(first.deskHandler.mock.calls).toEqual([[checkout], [checkedOut]]);
			expect(first.catalogHandler.mock.calls).toEqual([[request]]);
			const siblings = order === 'fifo' ? [checkedOut, stock] : [stock, checkedOut];
			expect(first.delivered).toEqual([checkout, request, ...siblings, approved]);

			const final = first.store.get();
			expect(final).toEqual({ session: 'first', ledger });
			expect(first.commit).toHaveBeenCalledTimes(1);
			const destinationEvents = first.receive.mock.calls.map(([packet]) => packet.event);
			expect(destinationEvents).toEqual([events.stockChanged, events.loanApproved]);
			for (const [packet] of first.receive.mock.calls) expect(packet.snapshot).toBe(final);
			expect(first.commit.mock.invocationCallOrder[0]!).toBeLessThan(first.receive.mock.invocationCallOrder[0]!);
			await first.sync.whenIdle();
			expect(backend.setItem).toHaveBeenCalledTimes(1);
			expect(JSON.parse(bytes.get('library')!)).toEqual(ledger);
		} finally {
			await first.stop();
		}

		const restarted = await startLibrary(order, backend, 'restarted');
		try {
			const restored = restarted.store.get();
			expect(restarted.storage).not.toBe(first.storage);
			expect(restored).toEqual({ session: 'restarted', ledger });
			expect(restored.ledger).not.toBe(first.store.get().ledger);
			const unrelated = { event: heartbeat, meta: null };
			restarted.bus.dispatch(unrelated);
			await restarted.loop.whenIdle();
			await restarted.sync.whenIdle();
			expect(restarted.delivered).toEqual([unrelated]);
			expect(restarted.deskHandler).not.toHaveBeenCalled();
			expect(restarted.catalogHandler).not.toHaveBeenCalled();
			expect(restarted.store.get()).toBe(restored);
			expect(restarted.commit).not.toHaveBeenCalled();
			expect(restarted.receive).not.toHaveBeenCalled();
		} finally {
			await restarted.stop();
		}
		expect(backend.getItem.mock.calls).toEqual([['library'], ['library']]);
		expect(backend.setItem).toHaveBeenCalledTimes(1);
		expect(backend.removeItem).not.toHaveBeenCalled();
	});
});
