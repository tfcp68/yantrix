import { uniqId, waitForEventOnce } from '@yantrix/utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	AutomataEventAdapter,
	AutomataSlice,
	CoreLoop,
	createDataDestinationAdapter,
	createDataSourceAdapter,
	createPromiseDataAdapter,
	createTimeoutClock,
	DEFAULT_TICK_MS,
	EffectScheduler,
	GenericAutomata,
	IAutomata,
	IAutomataEventAdapter,
	IAutomataEventBus,
	ICoreLoopClock,
	IDataDestination,
	IDataSource,
	ModelStore,
	NamedDataDestination,
	NamedDataSource,
	StorageSyncLoop,
	TAutomataActionPayload,
	TAutomataBaseEventType,
	TAutomataEventMetaType,
	TAutomataStateContext,
	TimedCoreLoop,
} from '../../automata/src';
import { createTestStorage } from './fixtures/storage';

/**
 * Minimal event set for unit tests
 */
enum UEvents {
	EVT_IN = 1,
	EVT_OUT = 2,
}

/**
 * Minimal states/actions for stub automata
 */
enum UStates {
	S1 = 10,
	S2 = 11,
}
enum UActions {
	DO = 100,
}

/**
 * Event meta contract for unit tests
 */
type TMeta = {
	[UEvents.EVT_IN]: { n?: number; id?: string };
	[UEvents.EVT_OUT]: object;
};

/**
 * Helper to form a typed EventBus event
 */
function toEvent<E extends TAutomataBaseEventType, M extends { [K in E]: any }>(
	event: E,
	meta: M[E],
): TAutomataEventMetaType<E, M> {
	return { event, meta };
}

/**
 * A lightweight stub of IAutomata that implements only what's needed by CoreLoop.
 * - Stores current state/context
 * - Records last dispatched action
 * - Returns context from getContext()
 * - Exposes lax validators
 */
class AutomataStub
implements IAutomata<
	UStates,
	UActions,
	UEvents,
	Record<UStates, any>,
	Record<UActions, any>,
	TMeta
> {
	public eventAdapter: IAutomataEventAdapter<
		UStates,
		UActions,
		UEvents,
		Record<UStates, any>,
		Record<UActions, any>,
		TMeta
	> | null = null;

	public readonly correlationId: string = uniqId();
	public state: UStates | null = UStates.S1;
	public context: Record<UStates, any>[UStates] | null = { value: 0 };
	public lastAction: UActions | null = null;

	validateEvent = ((x: any) => typeof x === 'number') as any;
	setEventValidator = (() => this) as any;
	validateState = ((x: any) => typeof x === 'number') as any;
	setStateValidator = (() => this) as any;
	validateAction = ((x: any) => typeof x === 'number') as any;
	setActionValidator = (() => this) as any;
	validateContext = ((_: any) => true) as any;
	setContextValidator = (() => this) as any;
	validateEventMeta = ((_: any) => true) as any;
	setEventMetaValidator = (() => this) as any;
	setEventAdapter = (adapter: IAutomataEventAdapter<
		UStates,
		UActions,
		UEvents,
		Record<UStates, any>,
		Record<UActions, any>,
		TMeta
	> | null) => {
		this.eventAdapter = adapter;
		return this;
	};

	enable = () => this;
	disable = () => this;
	isEnabled = () => true;
	isPaused = () => false;
	pause = () => this;
	resume = () => this;

	init = (() => this) as any;
	getReducer = () => null;

	getContext<K extends UStates = UStates>(): TAutomataStateContext<K, Record<UStates, any>> {
		return {
			state: this.state as K,
			context: this.context,
		};
	}

	setContext(context: TAutomataStateContext<UStates, Record<UStates, any>>) {
		this.state = context.state;
		this.context = context.context;
		return this;
	}

	collapseActionQueue() {
		return { actions: [], newState: this.getContext() };
	}

	getActionQueue() {
		return [];
	}

	clearActionQueue() {
		return this;
	}

	consumeAction() {
		return { action: null, newState: this.getContext() };
	}

	// Dispatch transitions S1 -> S2 and store last action
	dispatch(action: TAutomataActionPayload<UActions, Record<UActions, any>>):
	TAutomataStateContext<UStates, Record<UStates, any>> {
		this.lastAction = action.action;
		// Simulate a transition for wiring tests
		this.state = UStates.S2;
		// CoreLoop calls adapter.handleTransition(getContext()) after this
		return this.getContext();
	}
}

type TSrcPacket = { n: number };

/**
 * Creates a real Data Source (via `createDataSourceAdapter`) with an explicit id.
 * Lifecycle is observed through `isActive()`; `push(n)` enqueues a packet that the
 * source's listener maps to an EVT_OUT event.
 */
function createSourceStub(id: string): IDataSource<UEvents, TMeta, TSrcPacket> & { push: (n?: number) => void } {
	const Src = createDataSourceAdapter<UEvents, TMeta, TSrcPacket>()(NamedDataSource<TSrcPacket>);
	let setter: ((p: TSrcPacket) => void) | null = null;
	const src = new Src({
		id,
		afterInit: (_id, s) => {
			if (s) setter = s as (p: TSrcPacket) => void;
		},
	});
	src.addListener('emit', () => [{ event: UEvents.EVT_OUT, meta: {} }]);
	return Object.assign(src, {
		push: (n = 1) => setter?.({ n }),
	}) as IDataSource<UEvents, TMeta, TSrcPacket> & { push: (n?: number) => void };
}

/**
 * Creates a real Data Destination (via `createDataDestinationAdapter`) that triggers on
 * EVT_OUT and calls `spy` from its selector.
 */
function createDestinationStub(id: string, spy: (e: TAutomataEventMetaType<UEvents, TMeta>) => any):
IDataDestination<UEvents, TMeta, null, { tag: string }, void> {
	const Dst = createDataDestinationAdapter<UEvents, TMeta, null, { tag: string }, void>()(
		NamedDataDestination<{ tag: string }, void>,
	);
	const dst = new Dst({ id, resolver: async () => undefined });
	dst.createTrigger([UEvents.EVT_OUT], (event: TAutomataEventMetaType<UEvents, TMeta>) => {
		spy(event);
		return { tag: 'x' };
	});
	return dst as unknown as IDataDestination<UEvents, TMeta, null, { tag: string }, void>;
}

describe('committed transitions', () => {
	it('publishes an accepted self-transition once, ignores unavailable actions, and waits for queued actions to commit', async () => {
		const store = new ModelStore<{ counts: number[] }>({ counts: [] });
		const commits = vi.fn();
		store.subscribe(commits);
		const scheduler = new EffectScheduler<{ counts: number[] }, number, Record<number, any>>({
			store,
			matrices: [{
				[UEvents.EVT_OUT]: [({ meta }, model) => ({ counts: [...model.counts, meta.count] })],
			}],
		});
		const loop = new CoreLoop({ effectScheduler: scheduler });
		const bus = loop.getBus();
		const machine = new GenericAutomata();
		const adapter = new AutomataEventAdapter();
		const emit = vi.fn(({ context }) => ({ event: UEvents.EVT_OUT, meta: { count: context.count } }));
		adapter.addEventListener(UEvents.EVT_IN, ({ meta }) => ({ action: meta.action, payload: null }));
		adapter.addEventEmitter(UStates.S1, emit);
		machine.init({
			state: UStates.S1,
			context: { count: 0 },
			rootReducer: ({ state, context, action }) => {
				if (action === 1) return { state, context };
				if (action === 2) return { state, context: { count: context.count + 1 } };
				return { state, context, transitioned: false };
			},
		});
		loop.registerAutomata(machine, adapter);
		const counts: number[] = [];
		bus.subscribe(UEvents.EVT_OUT, ({ event, meta }) => {
			counts.push(meta.count);
			return { event, meta, task_id: 'observe', result: null };
		});
		const send = async (action: number) => {
			bus.dispatch({ event: UEvents.EVT_IN, meta: { action } });
			await loop.whenIdle();
		};

		await send(3);
		expect(store.get().counts).toEqual([]);
		expect(emit).not.toHaveBeenCalled();
		await send(1);
		expect(emit).toHaveBeenCalledTimes(1);
		expect(counts).toEqual([0]);
		expect(store.get().counts).toEqual([0]);

		machine.disable();
		await send(2);
		expect(emit).toHaveBeenCalledTimes(1);
		expect(store.get().counts).toEqual([0]);
		machine.enable().pause();
		await send(2);
		await send(3);
		await send(2);
		expect(machine.getContext().context.count).toBe(0);
		expect(emit).toHaveBeenCalledTimes(1);
		expect(store.get().counts).toEqual([0]);
		machine.resume();
		await loop.whenIdle();
		expect(machine.getContext().context.count).toBe(2);
		expect(emit).toHaveBeenCalledTimes(3);
		expect(counts).toEqual([0, 1, 2]);

		expect(store.get().counts).toEqual([0, 1, 2]);
		expect(commits).toHaveBeenCalledTimes(2);

		loop.unregisterAutomata(machine.correlationId);
		machine.dispatch({ action: 2, payload: null });
		await loop.whenIdle();
		expect(commits).toHaveBeenCalledTimes(2);
		expect(emit).toHaveBeenCalledTimes(4);
		expect(counts).toEqual([0, 1, 2]);
	});
	it('keeps emitted events in subscriber order alongside asynchronous bus tasks', async () => {
		const loop = new CoreLoop();
		const bus = loop.getBus();
		const outputs: string[] = [];
		bus.subscribe(UEvents.EVT_IN, ({ event, meta }) => ({
			event,
			meta,
			task_id: 'first',
			result: Promise.resolve([{ event: UEvents.EVT_OUT, meta: { origin: 'first' } }]),
		}));
		const adapter = new AutomataEventAdapter();
		adapter.addEventListener(UEvents.EVT_IN, () => ({ action: UActions.DO, payload: null }));
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: { origin: 'second' } }));
		const machine = new GenericAutomata();
		machine.init({ state: UStates.S1, context: null, rootReducer: () => ({ state: UStates.S2, context: null }) });
		loop.registerAutomata(machine, adapter);
		bus.subscribe(UEvents.EVT_OUT, ({ event, meta }) => {
			outputs.push(meta.origin);
			return { event, meta, task_id: 'observe', result: null };
		});

		bus.dispatch({ event: UEvents.EVT_IN, meta: null });
		expect(outputs).toEqual([]);
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(outputs).toEqual(['first', 'second']);
	});
});

describe('coreLoop unit tests (with stubbed Automata)', () => {
	let loop: CoreLoop<UEvents, TMeta>;
	let bus: IAutomataEventBus<UEvents, TMeta>;

	beforeEach(() => {
		loop = new CoreLoop<UEvents, TMeta>();
		bus = loop.getBus();
	});

	it('start/stop toggles EventBus running flag and is idempotent', () => {
		expect(bus.isRunning()).toBe(true);

		// idempotent start
		expect(() => loop.start()).not.toThrow();
		expect(bus.isRunning()).toBe(true);

		loop.stop();
		expect(bus.isRunning()).toBe(false);

		// idempotent stop
		expect(() => loop.stop()).not.toThrow();
		expect(bus.isRunning()).toBe(false);
	});

	it('registers and unregisters Automata; re-registering the same instance throws; basic wiring works with stub', async () => {
		const automata = new AutomataStub();
		const adapter = new AutomataEventAdapter();

		adapter.addEventListener(UEvents.EVT_IN, () => ({ action: UActions.DO, payload: null }));
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));

		expect(() => loop.registerAutomata(automata, adapter)).not.toThrow();
		expect(() => loop.registerAutomata(automata, adapter)).toThrow();

		const outSpy = vi.fn((e: TAutomataEventMetaType<UEvents, TMeta>) => ({
			event: e.event,
			meta: e.meta,
			task_id: uniqId(),
			result: null,
		}));
		bus.subscribe(UEvents.EVT_OUT, outSpy as any);

		// Trigger an input event and wait until EVT_OUT is published
		const waitOut = waitForEventOnce(bus, UEvents.EVT_OUT, 200);
		bus.dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await waitOut; // ensure EVT_OUT has been published

		expect(automata.lastAction).toBe(UActions.DO);
		expect(outSpy).toHaveBeenCalledTimes(1);
		expect(outSpy.mock.calls[0]![0]).toEqual(expect.objectContaining({ event: UEvents.EVT_OUT }));

		// Unregister and verify no more publications
		loop.unregisterAutomata(automata.correlationId);

		const waitOutAgain = waitForEventOnce<UEvents, TMeta>(bus, UEvents.EVT_OUT, 50) // short timeout
			.then(() => { throw new Error('Should not receive EVT_OUT after unregister'); })
			.catch(() => void 0); // expect timeout -> no events expected

		bus.dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await waitOutAgain;

		expect(outSpy).toHaveBeenCalledTimes(1); // unchanged
	});

	it('routes the delivered Event and its meta after an earlier bus subscriber updates them', async () => {
		const replacement = { id: 'updated' };
		bus.subscribe(UEvents.EVT_IN, (input) => {
			input.event = UEvents.EVT_OUT;
			input.meta = replacement;
			return { ...input, task_id: 'update-event', result: null };
		});
		const adapter = new AutomataEventAdapter<UEvents, TMeta>();
		const original = vi.fn(() => ({ action: UActions.DO, payload: null }));
		const updated = vi.fn(() => ({ action: UActions.DO, payload: null }));
		adapter.addEventListener(UEvents.EVT_IN, original);
		adapter.addEventListener(UEvents.EVT_OUT, updated);
		loop.registerAutomata(new AutomataStub(), adapter);

		bus.dispatch({ event: UEvents.EVT_IN, meta: { id: 'initial' } });
		await loop.whenIdle();

		expect(original).not.toHaveBeenCalled();
		expect(updated).toHaveBeenCalledOnce();
		expect(updated).toHaveBeenCalledWith({ event: UEvents.EVT_OUT, meta: replacement });
	});

	it('registers/unregisters Sources with explicit ids and respects start/stop lifecycle', () => {
		// Register before start -> not yet active
		const srcA = createSourceStub('srcA');
		loop.registerSource(srcA);
		expect(srcA.isActive()).toBe(false);

		loop.start();
		// Source registered before start IS started by loop.start() (fixes prior latent no-start behavior)
		expect(srcA.isActive()).toBe(true);

		// Register after start -> started immediately
		const srcB = createSourceStub('srcB');
		loop.registerSource(srcB);
		expect(srcB.isActive()).toBe(true);

		// Stop loop -> all sources should be stopped
		loop.stop();
		expect(srcB.isActive()).toBe(false);

		// Duplicate id should throw
		loop.start();
		const srcC = createSourceStub('srcC');
		loop.registerSource(srcC);
		expect(() => loop.registerSource(srcC)).toThrow();

		// Unregister is safe and idempotent
		expect(() => loop.unregisterSource('srcC')).not.toThrow();
		expect(() => loop.unregisterSource('srcC')).not.toThrow();
	});

	it('registers/unregisters Destinations and unsubscribes handlers on unregister/stop', async () => {
		const spy = vi.fn();
		const destinationId = uniqId();
		const dst = createDestinationStub(destinationId, spy);

		loop.registerDestination(dst);
		loop.start();

		// First event arrives (await bus processing)
		const firstEvt = waitForEventOnce(bus, UEvents.EVT_OUT, 200);
		bus.dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_OUT, {}));
		await firstEvt;
		expect(spy).toHaveBeenCalledTimes(1);

		// Unregister and ensure no more events are delivered
		loop.unregisterDestination(destinationId);
		const shouldTimeoutAfterUnregister = waitForEventOnce(bus, UEvents.EVT_OUT, 50)
			.then(() => {
				throw new Error('Should not receive EVT_OUT after unregister');
			})
			.catch(() => void 0); // expected timeout -> no event
		bus.dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_OUT, {}));
		await shouldTimeoutAfterUnregister;
		expect(spy).toHaveBeenCalledTimes(1);

		// Register again and verify stop() unbinds
		loop.registerDestination(dst);
		const secondEvt = waitForEventOnce(bus, UEvents.EVT_OUT, 200);
		bus.dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_OUT, {}));
		await secondEvt;
		expect(spy).toHaveBeenCalledTimes(2);

		loop.stop();

		const shouldTimeoutAfterStop = waitForEventOnce(bus, UEvents.EVT_OUT, 50)
			.then(() => {
				throw new Error('Should not receive EVT_OUT after stop');
			})
			.catch(() => void 0); // expected timeout -> no event
		bus.dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_OUT, {}));
		await shouldTimeoutAfterStop;
		expect(spy).toHaveBeenCalledTimes(2);

		bus.clearEventStack();

		loop.start();
		expect(() => loop.registerDestination(dst)).toThrow();

		// Unregister is idempotent
		expect(() => loop.unregisterDestination(destinationId)).not.toThrow();
		expect(() => loop.unregisterDestination(destinationId)).not.toThrow();
	});

	it('unregisterAutomata is safe to call twice', () => {
		const a = new AutomataStub();
		const adapter = new AutomataEventAdapter();
		loop.registerAutomata(a, adapter);

		expect(() => loop.unregisterAutomata(a.correlationId)).not.toThrow();
		expect(() => loop.unregisterAutomata(a.correlationId)).not.toThrow();
	});

	it('rejects registering sources/destinations without non-empty ids', () => {
		const badSrc = { id: '' } as unknown as IDataSource<UEvents, TMeta>;
		expect(() => loop.registerSource(badSrc)).toThrow();

		const badDst = { id: '' } as unknown as IDataDestination<UEvents, TMeta>;
		expect(() => loop.registerDestination(badDst)).toThrow();
	});

	it('createPromiseDataAdapter: register both halves; request → resolver → response reaches the bus on a tick', async () => {
		const [source, destination] = createPromiseDataAdapter<
			UEvents,
			TMeta,
			{ n: number },
			{ doubled: number }
		>({
			id: 'promise_adapter',
			requestEvents: [UEvents.EVT_IN],
			requestMapper: e => ({ n: (e.meta as TMeta[UEvents.EVT_IN])?.n ?? 0 }),
			resolver: async data => ({ doubled: data.n * 2 }),
			responseMapper: () => [{ event: UEvents.EVT_OUT, meta: {} }],
		});

		loop.registerSource(source);
		loop.registerDestination(destination);
		loop.start();

		const seen: (UEvents | null)[] = [];
		bus.subscribe(UEvents.EVT_OUT, (e) => {
			seen.push(e.event);
			return { event: e.event, meta: e.meta, task_id: uniqId(), result: null };
		});

		bus.dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, { n: 21 }));
		await new Promise(r => setTimeout(r, 0));
		loop.tick();

		expect(seen).toContain(UEvents.EVT_OUT);
	});

	it('a source push is drained to the bus on a tick', () => {
		const src = createSourceStub('tick_src');
		loop.registerSource(src);
		loop.start();

		const seen: (UEvents | null)[] = [];
		bus.subscribe(UEvents.EVT_OUT, (e) => {
			seen.push(e.event);
			return { event: e.event, meta: e.meta, task_id: uniqId(), result: null };
		});

		src.push(1);
		loop.tick();

		expect(seen).toEqual([UEvents.EVT_OUT]);
	});

	it('a push between ticks waits in the queue and is delivered on the next tick (pull semantics)', () => {
		const src = createSourceStub('pull_src');
		loop.registerSource(src);
		loop.start();

		let seen = 0;
		bus.subscribe(UEvents.EVT_OUT, (e) => {
			seen++;
			return { event: e.event, meta: e.meta, task_id: uniqId(), result: null };
		});

		src.push(1);
		expect(seen).toBe(0);

		loop.tick();
		expect(seen).toBe(1);
	});

	it('multiple pushes are all drained in a single tick', () => {
		const src = createSourceStub('burst_src');
		loop.registerSource(src);
		loop.start();

		const seen: (UEvents | null)[] = [];
		bus.subscribe(UEvents.EVT_OUT, (e) => {
			seen.push(e.event);
			return { event: e.event, meta: e.meta, task_id: uniqId(), result: null };
		});

		src.push(1);
		src.push(2);
		src.push(3);
		loop.tick();

		expect(seen.length).toBe(3);
	});
});

describe('coreLoop Effect batches', () => {
	interface ITestModel {
		count: number;
	}

	function createEffectLoop() {
		const store = new ModelStore<ITestModel>({ count: 0 });
		const scheduler = new EffectScheduler<ITestModel, UEvents, TMeta>({
			store,
			matrices: [{
				[UEvents.EVT_IN]: [(_event, model) => ({ ...model, count: model.count + 100 })],
				[UEvents.EVT_OUT]: [(_event, model) => ({ ...model, count: model.count + 1 })],
			}],
		});
		const effectLoop = new CoreLoop<UEvents, TMeta, ITestModel>({ effectScheduler: scheduler });
		const adapter = new AutomataEventAdapter() as IAutomataEventAdapter<
			UStates,
			UActions,
			UEvents,
			Record<UStates, any>,
			Record<UActions, any>,
			TMeta
		>;
		adapter.addEventListener(UEvents.EVT_IN, () => ({ action: UActions.DO, payload: null }));

		return { store, scheduler, effectLoop, adapter };
	}

	it('runs Effects only for Events emitted by an Event Adapter', async () => {
		const { store, effectLoop, adapter } = createEffectLoop();
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		effectLoop.registerAutomata(new AutomataStub(), adapter);

		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();

		// EVT_IN came from outside the FSM and must not run its +100 Effect.
		expect(store.get()).toEqual({ count: 1 });
	});

	it('commits all Adapter-emitted Events as one Effect batch', async () => {
		const { store, effectLoop, adapter } = createEffectLoop();
		const listener = vi.fn();
		store.subscribe(listener);
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		effectLoop.registerAutomata(new AutomataStub(), adapter);

		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();

		expect(store.get()).toEqual({ count: 2 });
		expect(listener).toHaveBeenCalledOnce();
	});

	it('waits for a direct dispatch and its asynchronous follow-up before committing effects in order', async () => {
		const store = new ModelStore<{ counts: number[] }>({ counts: [] });
		const commits = vi.fn();
		store.subscribe(commits);
		const scheduler = new EffectScheduler<{ counts: number[] }, number, Record<number, any>>({
			store,
			matrices: [{
				[UEvents.EVT_OUT]: [({ meta }, model) => ({ counts: [...model.counts, meta.count] })],
			}],
		});
		const loop = new CoreLoop({ effectScheduler: scheduler });
		const machine = new GenericAutomata();
		machine.init({
			state: UStates.S1,
			context: { count: 0 },
			rootReducer: ({ state, context }) => ({ state, context: { count: context.count + 1 } }),
		});
		const adapter = new AutomataEventAdapter();
		adapter.addEventListener(UEvents.EVT_IN, () => ({ action: UActions.DO, payload: null }));
		adapter.addEventEmitter(UStates.S1, ({ context }) => ({
			event: UEvents.EVT_OUT,
			meta: { count: context.count },
		}));
		loop.registerAutomata(machine, adapter);
		let release!: () => void;
		const work = new Promise<void>((resolve) => {
			release = resolve;
		});
		loop.getBus().subscribe(UEvents.EVT_OUT, ({ event, meta }) => ({
			event,
			meta,
			task_id: 'delayed-input',
			result: meta.count === 1 ? work.then(() => [{ event: UEvents.EVT_IN, meta: {} }]) : null,
		}));

		machine.dispatch({ action: UActions.DO, payload: null });
		await Promise.resolve();
		expect(commits).not.toHaveBeenCalled();
		release();
		await loop.whenIdle();

		expect(store.get().counts).toEqual([1, 2]);
		expect(commits).toHaveBeenCalledOnce();
	});

	it('discards emissions from a failed bus drain when a fresh input is dispatched immediately', async () => {
		const { effectLoop, adapter, store } = createEffectLoop();
		const commits = vi.fn();
		store.subscribe(commits);
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		const machine = new GenericAutomata<UEvents, TMeta>();
		machine.init({ state: UStates.S1, context: null, rootReducer: () => ({ state: UStates.S2, context: null }) });
		effectLoop.registerAutomata(machine, adapter);
		const bus = effectLoop.getBus();
		const fail = () => {
			throw new Error('subscriber failed');
		};
		bus.subscribe(UEvents.EVT_OUT, fail);
		const input = toEvent<UEvents, TMeta>(UEvents.EVT_IN, {});

		expect(() => machine.dispatch({ action: UActions.DO, payload: null })).toThrow('subscriber failed');
		const failedDrain = effectLoop.whenIdle();
		bus.unsubscribe(UEvents.EVT_OUT, fail);
		bus.dispatch(input);

		await expect(failedDrain).rejects.toThrow('subscriber failed');
		await effectLoop.whenIdle();
		expect(store.get().count).toBe(1);
		expect(commits).toHaveBeenCalledOnce();
	});

	it('updates wildcard Destinations with the committed Data Model after Effects', async () => {
		const { store, effectLoop, adapter } = createEffectLoop();
		const update = vi.fn();
		const Dst = createDataDestinationAdapter<UEvents, TMeta, ITestModel, { count: number }, void>()(
			NamedDataDestination<{ count: number }, void>,
		);
		const destination = new Dst({ id: 'model_destination', resolver: async () => undefined });
		destination.createTrigger(null, (event, model) => {
			update(event, model);
			return { count: model?.count ?? -1 };
		});
		effectLoop.registerDestination(destination);
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		effectLoop.registerAutomata(new AutomataStub(), adapter);

		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();

		expect(update).toHaveBeenCalledOnce();
		expect(update).toHaveBeenCalledWith(
			expect.objectContaining({ event: UEvents.EVT_OUT }),
			store.get(),
		);
		expect(store.get()).toEqual({ count: 1 });
	});

	it('routes committed Events once per Destination and preserves Destination registration order', async () => {
		const { effectLoop, adapter } = createEffectLoop();
		const calls: string[] = [];
		const destination = (id: string, boundEvents: Array<UEvents | null>) => ({
			id,
			getBoundEvents: () => boundEvents,
			update: (event: TAutomataEventMetaType<UEvents, TMeta>) => {
				calls.push(`${id}:${String(event.event)}`);
			},
			start: () => {},
			stop: () => {},
		}) as unknown as IDataDestination<UEvents, TMeta, ITestModel>;
		const first = destination('first', [null]);
		// A custom Destination may expose overlapping bindings. CoreLoop must still
		// route the Event once rather than once per matching index entry.
		const second = destination('second', [UEvents.EVT_OUT, null]);

		effectLoop.registerDestination(first);
		effectLoop.registerDestination(second);
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		effectLoop.registerAutomata(new AutomataStub(), adapter);

		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();

		expect(calls).toEqual(['first:2', 'first:2', 'second:2', 'second:2']);

		effectLoop.unregisterDestination('second');
		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();

		expect(calls).toEqual(['first:2', 'first:2', 'second:2', 'second:2', 'first:2', 'first:2']);
	});

	it('registers a Slice as one unit and removes its machines and Effect Matrix together', async () => {
		const store = new ModelStore<ITestModel>({ count: 0 });
		const scheduler = new EffectScheduler<ITestModel, UEvents, TMeta>({ store });
		const effectLoop = new CoreLoop<UEvents, TMeta, ITestModel>({ effectScheduler: scheduler });
		const adapter = new AutomataEventAdapter() as IAutomataEventAdapter<
			UStates,
			UActions,
			UEvents,
			Record<UStates, any>,
			Record<UActions, any>,
			TMeta
		>;
		adapter.addEventListener(UEvents.EVT_IN, () => ({ action: UActions.DO, payload: null }));
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		const machine = new AutomataStub();
		machine.setEventAdapter(adapter);
		const slice = new AutomataSlice<ITestModel, UEvents, TMeta>({
			id: 'counter',
			effectMatrix: {
				[UEvents.EVT_OUT]: [(_event, model) => ({ ...model, count: model.count + 1 })],
			},
		});
		slice.addMachine('counter-machine', machine);

		effectLoop.registerSlice(slice);
		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();
		expect(store.get()).toEqual({ count: 1 });

		effectLoop.unregisterSlice(slice.id);
		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();
		expect(store.get()).toEqual({ count: 1 });
	});

	it('commits one snapshot for a cascade handled by effects in two registered slices', async () => {
		enum OrderEvent { PlaceOrder = 1, OrderPlaced, OrderAudited }

		function emitOn(input: OrderEvent, output: OrderEvent) {
			const machine = new GenericAutomata().init({
				state: UStates.S1,
				context: null,
				rootReducer: () => ({ state: UStates.S2, context: null }),
			});
			const adapter = new AutomataEventAdapter();
			adapter.addEventListener(input, () => ({ action: UActions.DO, payload: null }));
			adapter.addEventEmitter(UStates.S2, () => ({ event: output, meta: null }));
			return machine.setEventAdapter(adapter);
		}

		const initial = { orders: 0, observedOrders: 0, auditRecords: 0 };
		const store = new ModelStore(initial);
		const loop = new CoreLoop({ effectScheduler: new EffectScheduler({ store }) });
		const commits = vi.fn();
		store.subscribe(commits);
		const checkout = new AutomataSlice<typeof initial>({
			id: 'checkout',
			effectMatrix: {
				[OrderEvent.OrderPlaced]: [(_event, model) => ({ ...model, orders: model.orders + 1 })],
			},
		});
		checkout.addMachine('checkout', emitOn(OrderEvent.PlaceOrder, OrderEvent.OrderPlaced));
		const audit = new AutomataSlice<typeof initial>({
			id: 'audit',
			effectMatrix: {
				[OrderEvent.OrderPlaced]: [(_event, model) => ({ ...model, observedOrders: model.observedOrders + 1 })],
				[OrderEvent.OrderAudited]: [(_event, model) => ({ ...model, auditRecords: model.auditRecords + 1 })],
			},
		});
		audit.addMachine('audit', emitOn(OrderEvent.OrderPlaced, OrderEvent.OrderAudited));
		loop.registerSlice(checkout).registerSlice(audit);

		const order = { event: OrderEvent.PlaceOrder, meta: null };
		loop.getBus().dispatch(order);
		await loop.whenIdle();
		const first = { orders: 1, observedOrders: 1, auditRecords: 1 };
		expect(commits.mock.calls).toEqual([[first, initial]]);

		loop.unregisterSlice(audit.id);
		loop.getBus().dispatch(order);
		await loop.whenIdle();
		expect(commits.mock.calls).toEqual([[first, initial], [{ ...first, orders: 2 }, first]]);
	});

	it('routes events to the current slice members and detaches the slice on unregister', async () => {
		const { effectLoop, adapter } = createEffectLoop();
		const first = new AutomataStub().setEventAdapter(adapter);
		const replacement = new AutomataStub().setEventAdapter(adapter);
		const slice = new AutomataSlice<ITestModel, UEvents, TMeta>({ id: 'counter' });
		slice.addMachine('active', first);
		effectLoop.registerSlice(slice);
		slice.removeMachine('active').addMachine('active', replacement);

		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();
		expect(first.lastAction).toBeNull();
		expect(replacement.lastAction).toBe(UActions.DO);

		effectLoop.unregisterSlice(slice.id);
		replacement.lastAction = null;
		slice.addMachine('inactive', first);
		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();
		expect(first.lastAction).toBeNull();
		expect(replacement.lastAction).toBeNull();
	});

	it('preserves an existing registration if a running slice cannot add a duplicate machine', async () => {
		const { effectLoop, adapter } = createEffectLoop();
		const existing = new AutomataStub().setEventAdapter(adapter);
		effectLoop.registerAutomata(existing);
		const slice = new AutomataSlice<ITestModel, UEvents, TMeta>({ id: 'counter' });
		effectLoop.registerSlice(slice);

		expect(() => slice.addMachine('duplicate', existing)).toThrow('already registered');
		expect(slice.getMachines()).toEqual({});
		effectLoop.unregisterSlice(slice.id);
		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));
		await effectLoop.whenIdle();
		expect(existing.lastAction).toBe(UActions.DO);
	});

	it('persists a committed batch after a subscriber throws and resumes Destination updates on the next batch', async () => {
		const { store, effectLoop, adapter } = createEffectLoop();
		const failure = new Error('subscriber failed');
		store.subscribe(vi.fn().mockImplementationOnce(() => {
			throw failure;
		}));
		const storage = createTestStorage<number>({ id: 'counter' });
		const sync = new StorageSyncLoop({ store, session: null });
		sync.addStorage({
			storage,
			select: model => model.count,
			hydrate: (_model, count) => ({ count }),
		});
		sync.start();
		const laterSubscriber = vi.fn();
		store.subscribe(laterSubscriber);
		const Dst = createDataDestinationAdapter<UEvents, TMeta, ITestModel, ITestModel, void>()(
			NamedDataDestination<ITestModel, void>,
		);
		const destination = new Dst({ id: 'counter', resolver: async () => undefined });
		destination.createTrigger(null, (_event, model) => model ?? null);
		const update = vi.spyOn(destination, 'update');
		effectLoop.registerDestination(destination);
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		effectLoop.registerAutomata(new AutomataStub(), adapter);
		const input = toEvent<UEvents, TMeta>(UEvents.EVT_IN, {});

		effectLoop.getBus().dispatch(input);
		const firstBatch = effectLoop.whenIdle();
		await expect(firstBatch).rejects.toBeInstanceOf(AggregateError);
		await expect(firstBatch).rejects.toMatchObject({ errors: [failure] });
		expect(store.get()).toEqual({ count: 1 });
		expect(laterSubscriber).toHaveBeenCalledWith(store.get(), { count: 0 });
		expect(update).not.toHaveBeenCalled();
		await sync.whenIdle();
		await expect(storage.load()).resolves.toBe(1);

		effectLoop.getBus().dispatch(input);
		await effectLoop.whenIdle();
		expect(store.get()).toEqual({ count: 2 });
		expect(update).toHaveBeenCalledOnce();
		expect(update).toHaveBeenCalledWith(expect.objectContaining({ event: UEvents.EVT_OUT }), store.get());
		await sync.stop();
		await expect(storage.load()).resolves.toBe(2);
	});

	it('exposes Effect failures through whenIdle without a partial commit', async () => {
		const initial = { count: 0 };
		const store = new ModelStore<ITestModel>(initial);
		const scheduler = new EffectScheduler<ITestModel, UEvents, TMeta>({
			store,
			matrices: [{
				[UEvents.EVT_OUT]: [() => { throw new Error('effect failed'); }],
			}],
		});
		const effectLoop = new CoreLoop<UEvents, TMeta, ITestModel>({ effectScheduler: scheduler });
		const adapter = new AutomataEventAdapter() as IAutomataEventAdapter<
			UStates,
			UActions,
			UEvents,
			Record<UStates, any>,
			Record<UActions, any>,
			TMeta
		>;
		adapter.addEventListener(UEvents.EVT_IN, () => ({ action: UActions.DO, payload: null }));
		adapter.addEventEmitter(UStates.S2, () => ({ event: UEvents.EVT_OUT, meta: {} }));
		effectLoop.registerAutomata(new AutomataStub(), adapter);

		effectLoop.getBus().dispatch(toEvent<UEvents, TMeta>(UEvents.EVT_IN, {}));

		await expect(effectLoop.whenIdle()).rejects.toThrow('effect failed');
		expect(store.get()).toBe(initial);
		await expect(effectLoop.whenIdle()).resolves.toBeUndefined();
	});
});

describe('timedCoreLoop (clock-driven)', () => {
	it('start() arms the clock with tick(); the armed callback drains a source; stop() disarms', () => {
		let armed: (() => void) | null = null;
		let stopped = 0;
		const clock: ICoreLoopClock = {
			start: (cb) => { armed = cb; },
			stop: () => { stopped++; },
		};

		const loop = new TimedCoreLoop<UEvents, TMeta>({ clock });
		const bus = loop.getBus();

		const src = createSourceStub('timed_src');
		loop.registerSource(src);
		loop.start();

		// start() registered the clock callback but did not tick yet.
		expect(armed).toBeTypeOf('function');

		const seen: (UEvents | null)[] = [];
		bus.subscribe(UEvents.EVT_OUT, (e) => {
			seen.push(e.event);
			return { event: e.event, meta: e.meta, task_id: uniqId(), result: null };
		});

		// Firing the armed callback (what the real clock does each tick) drains the queued push.
		src.push(1);
		armed!();
		expect(seen).toEqual([UEvents.EVT_OUT]);

		loop.stop();
		expect(stopped).toBe(1);
	});

	it('stop() halts the real timer chain — tick() stops firing after stop() (no zombie clock)', () => {
		vi.useFakeTimers();
		try {
			// Real default clock (createTimeoutClock), not an injected fake
			const loop = new TimedCoreLoop<UEvents, TMeta>();
			const tickSpy = vi.spyOn(loop, 'tick');
			loop.start();

			vi.advanceTimersByTime(DEFAULT_TICK_MS * 3);
			const ticksWhileRunning = tickSpy.mock.calls.length;
			expect(ticksWhileRunning).toBeGreaterThanOrEqual(1); // the clock really fired

			loop.stop();
			vi.advanceTimersByTime(DEFAULT_TICK_MS * 10);
			// The setTimeout chain must be dead after stop(): not a single extra tick.
			expect(tickSpy).toHaveBeenCalledTimes(ticksWhileRunning);
		} finally {
			vi.useRealTimers();
		}
	});

	it('createTimeoutClock catch-up: an overrunning tick reschedules with delay 0, a fast one with tickMs', () => {
		vi.useFakeTimers();
		try {
			const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
			const clock = createTimeoutClock(33);

			let overrun = true;
			clock.start(() => {
				if (overrun) {
					overrun = false;
					// Simulate a tick that overruns its 33ms budget by taking 50ms.
					vi.setSystemTime(Date.now() + 50);
				}
			});

			// Fire the first tick (scheduled at 33ms): it overruns, so the next delay clamps to 0
			// (catch-up); the following fast tick reschedules with the full 33ms again.
			vi.advanceTimersByTime(33);

			const delays = setTimeoutSpy.mock.calls.map(c => c[1]);
			expect(delays).toContain(0); // load-bearing: catch-up clamps elapsed(50) > tickMs(33) to max(0, -17) = 0
			expect(delays.every(d => d === 0)).toBe(false); // and it does NOT collapse to 0 forever — steady cadence is tickMs

			clock.stop();
		} finally {
			vi.useRealTimers();
		}
	});

	it('createTimeoutClock.start() is leak-proof: re-arming drops the prior timer (one live chain, not N)', () => {
		vi.useFakeTimers();
		try {
			let ticks = 0;
			const clock = createTimeoutClock(33);

			// Three arms without a stop in between — only the last chain must survive.
			clock.start(() => {
				ticks++;
			});
			clock.start(() => {
				ticks++;
			});
			clock.start(() => {
				ticks++;
			});

			vi.advanceTimersByTime(33);
			expect(ticks).toBe(1); // without the clearTimeout guard this would be 3 (three orphaned chains)

			clock.stop();
		} finally {
			vi.useRealTimers();
		}
	});

	it('no timer leak: outstanding setTimeout count stays at one across re-arms and drops to zero on stop', () => {
		vi.useFakeTimers();
		try {
			const clock = createTimeoutClock(33);
			expect(vi.getTimerCount()).toBe(0); // nothing scheduled before start

			clock.start(() => {});
			expect(vi.getTimerCount()).toBe(1); // exactly one live chain

			clock.start(() => {});
			clock.start(() => {});
			expect(vi.getTimerCount()).toBe(1); // re-arms drop the prior timer - still one, not three

			// let it self-reschedule a few times — a self-scheduling clock must keep exactly one pending timer
			vi.advanceTimersByTime(33 * 5);
			expect(vi.getTimerCount()).toBe(1);

			clock.stop();
			expect(vi.getTimerCount()).toBe(0); // stop() fully tears the chain down - no leaked timer
		} finally {
			vi.useRealTimers();
		}
	});

	it('no resurrection: stop() called from inside a tick does not reschedule a zombie chain', () => {
		vi.useFakeTimers();
		try {
			const clock = createTimeoutClock(33);
			const tick = vi.fn(() => {
				clock.stop(); // reentrant stop, the running tick must not schedule the next timer after this
			});
			clock.start(tick);

			vi.advanceTimersByTime(33);
			expect(tick).toHaveBeenCalledTimes(1);
			expect(vi.getTimerCount()).toBe(0); // must be dead — no timer rescheduled after the in-tick stop()

			vi.advanceTimersByTime(33 * 100);
			expect(tick).toHaveBeenCalledTimes(1); // truly dead, no zombie chain
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it('createTimeoutClock rejects an async onTick — typed away at compile time, thrown at runtime', () => {
		const clock = createTimeoutClock(33);
		// @ts-expect-error async onTick is forbidden by the ICoreLoopClock type (its Promise return infers `never`).
		expect(() => clock.start(async () => {})).toThrow(/synchronous/);
	});

	it('sustained run: exactly one callback per interval and never more than one pending timer', () => {
		vi.useFakeTimers();
		try {
			const tick = vi.fn();
			const clock = createTimeoutClock(33);
			clock.start(tick);

			for (let i = 1; i <= 10; i++) {
				vi.advanceTimersByTime(33);
				expect(tick).toHaveBeenCalledTimes(i); // one fire per interval
				expect(vi.getTimerCount()).toBe(1); // exactly one pending timer at all times
			}

			clock.stop();
			expect(vi.getTimerCount()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it('idempotent: repeated start()/stop() touch the clock exactly once (clock is idempotent per ICoreLoopClock contract)', () => {
		let starts = 0;
		let stops = 0;
		let clockRunning = false;
		const clock: ICoreLoopClock = {
			start: () => {
				if (clockRunning) return;
				clockRunning = true;
				starts++;
			},
			stop: () => {
				if (!clockRunning) return;
				clockRunning = false;
				stops++;
			},
		};
		const loop = new TimedCoreLoop<UEvents, TMeta>({ clock });

		loop.start();
		loop.start(); // gard in base: super.start() no-ops, clock.start() sees clockRunning=true
		loop.start();
		expect(starts).toBe(1);

		loop.stop();
		loop.stop(); // gard in base: super.stop() no-ops, clock.stop() sees clockRunning=false
		expect(stops).toBe(1);
	});

	it('custom tickMs threads into the default clock', () => {
		vi.useFakeTimers();
		try {
			const loop = new TimedCoreLoop<UEvents, TMeta>({ tickMs: 100 });
			const bus = loop.getBus();

			const src = createSourceStub('slow_src');
			loop.registerSource(src);
			loop.start();

			const seen: (UEvents | null)[] = [];
			bus.subscribe(UEvents.EVT_OUT, (e) => {
				seen.push(e.event);
				return { event: e.event, meta: e.meta, task_id: uniqId(), result: null };
			});

			src.push(1);
			vi.advanceTimersByTime(99);
			expect(seen).toEqual([]); // not yet — interval is 100ms

			vi.advanceTimersByTime(1);
			expect(seen).toEqual([UEvents.EVT_OUT]);

			loop.stop();
		} finally {
			vi.useRealTimers();
		}
	});
});
