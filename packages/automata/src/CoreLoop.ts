import AutomataEventAdapter from './EventAdapter';
import BasicEventBus from './EventBus';
import {
	TAutomataBaseActionType,
	TAutomataBaseEventType,
	TAutomataBaseStateType,
	TAutomataEventMetaType,
	TAutomataEventStack,
	TEffectFlushResult,
} from './types';
import {
	IAutomata,
	IAutomataEventAdapter,
	IAutomataEventBus,
	IAutomataSlice,
	IDataDestination,
	IDataSource,
	IEffectScheduler,
} from './types/interfaces';

type TUnsub = () => void;

type TRegisteredAutomata = {
	id: string;
	unsubs: TUnsub[];
};

type TRegisteredDestination = {
	id: string;
	order: number;
	boundEvents: Array<number | null>;
	update: (event: TAutomataEventMetaType<number, Record<number, any>>, model?: object) => void;
	subscribe: () => void;
	unsubscribe: () => void;
	start: () => void;
	stop: () => void;
};

type TCompatibleEventMeta<
	Event extends number,
	Local extends Record<Event, unknown>,
	Global extends Record<Event, unknown>,
> = {
	[Key in Event]: [Local[Key] | null] extends [Global[Key] | null]
		? [Global[Key] | null] extends [Local[Key] | null] ? never : Key
		: Key;
}[Event] extends never ? unknown : never;

type TSliceRegistration<
	Event extends number,
	Meta extends Record<Event, unknown>,
	Model extends object,
	SliceEvent extends Event,
> = Pick<IAutomataSlice<SliceEvent, Meta, Model>, 'getMachines' | 'onMachinesChanged'>
& Pick<IAutomataSlice<Event, Meta, Model>, 'getEventMatrix'>;

type TRegisteredSlice = {
	slice: { start: () => void; stop: (clearStack?: boolean) => void };
	detach: TUnsub;
};

/** Constructor props for {@link CoreLoop}. Subclasses extend this (e.g. {@link TimedCoreLoop}). */
export type TCoreLoopProps<
	EventType extends TAutomataBaseEventType = TAutomataBaseEventType,
	EventMetaType extends { [K in EventType]: any } = Record<EventType, any>,
	ModelType extends object = Record<string, any>,
> = {
	bus?: IAutomataEventBus<EventType, EventMetaType>;
	effectScheduler?: IEffectScheduler<ModelType, EventType, EventMetaType>;
};

/**
 * `CoreLoop` is the `Main Loop` that connects:
 * - an `Event Bus` (pub/sub for `Events`),
 * - `Slices` or individual `FSMs` (`IAutomata`) through `Event Adapters`,
 * - an optional `Effect Scheduler` and global `Data Model`,
 * - `Sources` (`IDataSource`, producers of `Events`),
 * - `Destinations` (`IDataDestination`, consumers of `Events` and committed models).
 *
 * Driver-agnostic: the loop only knows how to drain `Sources` on a `tick()`. *When* to tick is left to a
 * driver — call `tick()` manually, from a reactive observer, or use {@link TimedCoreLoop} for a clock.
 *
 * Generics:
 * - `EventType`: enum/number of `Events`
 * - `EventMetaType`: a map from `EventType` to `Event Meta` shape
 * - `ModelType`: the application-global `Data Model` snapshot
 */
export class CoreLoop<
	EventType extends TAutomataBaseEventType = TAutomataBaseEventType,
	EventMetaType extends { [K in EventType]: any } = Record<EventType, any>,
	ModelType extends object = Record<string, any>,
> {
	/** Hard cap on the per-drain pull loop; protects against a misbehaving source generator. */
	private static readonly DRAIN_GUARD = 10_000;

	private readonly bus: IAutomataEventBus<EventType, EventMetaType>;
	private readonly effectScheduler: IEffectScheduler<ModelType, EventType, EventMetaType> | null;
	// Insertion order follows committed transitions, even when a direct dispatch triggers another machine synchronously.
	private readonly pendingEmissions = new Map<TAutomataEventStack<EventType, EventMetaType>, boolean>();
	private scheduledFlush: Promise<void> | null = null;
	private effectFlushPromise: Promise<void> | null = null;
	private readonly automata: Map<string, TRegisteredAutomata> = new Map();
	private readonly destinations: Map<string, TRegisteredDestination> = new Map();
	private readonly destinationsByEvent: Map<number, Set<TRegisteredDestination>> = new Map();
	private readonly wildcardDestinations: Set<TRegisteredDestination> = new Set();
	private readonly slices: Map<string, TRegisteredSlice> = new Map();
	private destinationRegistrationOrder = 0;
	private readonly sources: Map<string, {
		id: string;
		src: IDataSource<EventType, EventMetaType, any>;
		start: () => void;
		stop: () => void;
	}> = new Map();

	private started = false;

	protected readonly publishToBus = (
		event: TAutomataEventMetaType<EventType, EventMetaType>,
	): void => {
		this.bus.dispatch(event);
	};

	constructor(props: TCoreLoopProps<EventType, EventMetaType, ModelType> = {}) {
		this.bus = (props.bus ?? (new BasicEventBus() as unknown as IAutomataEventBus<EventType, EventMetaType>));
		this.effectScheduler = props.effectScheduler ?? null;
	}

	public getBus(): IAutomataEventBus<EventType, EventMetaType> {
		return this.bus;
	}

	public getEffectScheduler(): IEffectScheduler<ModelType, EventType, EventMetaType> | null {
		return this.effectScheduler;
	}

	/** Resolves after the `Event` cascade and its `Effect` batch have both completed. */
	public async whenIdle(): Promise<void> {
		await this.bus.whenIdle();
		const flushPromise = this.effectFlushPromise;
		if (!flushPromise) return;
		try {
			await flushPromise;
		} finally {
			if (this.effectFlushPromise === flushPromise) this.effectFlushPromise = null;
		}
	}

	private deliverEmissions(
		events: TAutomataEventStack<EventType, EventMetaType>,
		busTask: TAutomataEventStack<EventType, EventMetaType> | null,
	): void {
		if (!events.length) return;
		const pending = this.effectScheduler ? events.slice() : null;
		if (pending) this.pendingEmissions.set(pending, false);
		try {
			if (busTask) busTask.push(...events);
			else this.bus.dispatch(...events);
		} finally {
			// A direct dispatch must enter the bus before we can wait for its whole cascade.
			if (pending) this.awaitEffectBatch(pending);
		}
	}

	private awaitEffectBatch(events: TAutomataEventStack<EventType, EventMetaType>): void {
		this.effectFlushPromise = this.bus.whenIdle().then(() => {
			this.pendingEmissions.set(events, true);
			// All emissions in a drain become ready together. Flush them as one transaction.
			this.scheduledFlush ??= Promise.resolve().then(() => {
				this.scheduledFlush = null;
				this.flushEffects();
			});
			return this.scheduledFlush;
		}, () => {
			// The bus reports the error through whenIdle. Discard only emissions from that failed drain.
			this.pendingEmissions.delete(events);
		});
		// CoreLoop.whenIdle exposes scheduler failures to callers.
		void this.effectFlushPromise.catch(() => {});
	}

	private flushEffects(): TEffectFlushResult<ModelType> | null {
		if (!this.effectScheduler) return null;

		const events: TAutomataEventStack<EventType, EventMetaType> = [];
		for (const [group, ready] of this.pendingEmissions) {
			if (!ready) continue;
			events.push(...group);
			this.pendingEmissions.delete(group);
		}
		for (const event of events) this.effectScheduler.enqueue(event);
		const result = this.effectScheduler.flush();

		if (result.changed) {
			const eventsByDestination = new Map<TRegisteredDestination, typeof events>();
			for (const event of events) {
				const matchingDestinations = new Set(this.wildcardDestinations);
				if (event.event !== null) {
					for (const destination of this.destinationsByEvent.get(event.event) ?? []) {
						matchingDestinations.add(destination);
					}
				}

				for (const destination of matchingDestinations) {
					const destinationEvents = eventsByDestination.get(destination);
					if (destinationEvents) destinationEvents.push(event);
					else eventsByDestination.set(destination, [event]);
				}
			}

			const orderedDestinations = [...eventsByDestination.keys()]
				.sort((left, right) => left.order - right.order);
			for (const destination of orderedDestinations) {
				for (const event of eventsByDestination.get(destination) ?? []) {
					destination.update(event, result.model);
				}
			}
		}

		return result;
	}

	/** Registers a `Slice`'s `FSMs` and `Effect Matrix` as one composition unit. */
	public registerSlice(slice: IAutomataSlice<EventType, EventMetaType, ModelType>): this;
	public registerSlice<SliceEvent extends EventType, SliceMeta extends Record<SliceEvent, unknown>>(
		slice: IAutomataSlice<SliceEvent, SliceMeta, ModelType>
			& TCompatibleEventMeta<SliceEvent, SliceMeta, EventMetaType>,
	): this;
	public registerSlice<SliceEvent extends EventType, SliceMeta extends Record<SliceEvent, unknown>>(
		slice: IAutomataSlice<SliceEvent, SliceMeta, ModelType>,
	): this {
		// The registration surface only observes machines and reads the matrix. The per-key check above
		// establishes the same metadata in both directions for every ID shared with the loop.
		const composition = slice as unknown as TSliceRegistration<EventType, EventMetaType, ModelType, SliceEvent>;
		if (!this.effectScheduler) throw new Error('CoreLoop requires an Effect Scheduler to register a Slice');
		if (!slice.id) throw new Error('Slice must provide a non-empty string id');
		if (this.slices.has(slice.id)) throw new Error(`Slice with id "${slice.id}" already registered`);

		const registrations = new Map<string, TRegisteredAutomata>();
		const register = (machine: IAutomata<any, any, SliceEvent, any, any, EventMetaType>) => {
			this.registerAutomata(machine);
			registrations.set(machine.correlationId, this.automata.get(machine.correlationId)!);
		};
		const unregister = (machineId: string) => {
			const registration = registrations.get(machineId);
			if (registration && registration === this.automata.get(machineId)) this.unregisterAutomata(machineId);
			registrations.delete(machineId);
		};
		let stopObserving: TUnsub | undefined;
		let removeEffectMatrix: TUnsub = () => {};
		const detach = () => {
			stopObserving?.();
			for (const machineId of registrations.keys()) unregister(machineId);
			removeEffectMatrix();
		};
		try {
			for (const machine of Object.values(composition.getMachines())) register(machine);
			stopObserving = composition.onMachinesChanged?.(register, machine => unregister(machine.correlationId));
			removeEffectMatrix = this.effectScheduler.addMatrix(composition.getEventMatrix());
			slice.start();
			this.slices.set(slice.id, { slice, detach });
		} catch (error) {
			detach();
			throw error;
		}

		return this;
	}

	/** Removes a `Slice`'s `FSMs` and `Effect Matrix` together. */
	public unregisterSlice(id: string): this {
		const registered = this.slices.get(id);
		if (!registered) return this;

		registered.detach();
		registered.slice.stop(false);
		this.slices.delete(id);
		return this;
	}

	/**
	 * Registers an automata and wires data flow:
	 * - Event Bus -> Event Adapter -> Actions -> dispatch to the Automata
	 * - FSM transitions -> Event Adapter -> Events -> Event Bus (via EventBus-aware adapter)
	 *
	 * Assumptions:
	 * - The adapter is already configured with addEventListener(...) and addEventEmitter(...) mappings.
	 *
	 * @template StateType Automata state enum (number)
	 * @template ActionType Automata action enum (number)
	 * @template ContextType State -> Context mapping
	 * @template PayloadType Action -> Payload mapping
	 * @param machine Automata instance to register; keyed by its own correlationId
	 * @param adapter Optional AutomataEventAdapter; created if not provided
	 * @throws Error when the same automata instance is already registered
	 * @returns This CoreLoop instance (for chaining)
	 */
	public registerAutomata<
		StateType extends TAutomataBaseStateType,
		ActionType extends TAutomataBaseActionType,
		ContextType extends { [K in StateType]: any } = Record<StateType, any>,
		PayloadType extends { [K in ActionType]: any } = Record<ActionType, any>,
		MachineEvent extends EventType = EventType,
	>(
		machine: IAutomata<StateType, ActionType, MachineEvent, ContextType, PayloadType, EventMetaType>,
		adapter?: IAutomataEventAdapter<StateType, ActionType, MachineEvent, ContextType, PayloadType, EventMetaType>,
	): this {
		const id = machine.correlationId;
		if (this.automata.has(id)) throw new Error(`Automata with id "${id}" already registered`);

		const bridge
			= adapter
			?? machine.eventAdapter
			?? (new AutomataEventAdapter() as unknown as IAutomataEventAdapter<
				StateType,
				ActionType,
				MachineEvent,
				ContextType,
				PayloadType,
				EventMetaType
			>);

		machine.setEventAdapter(bridge);

		// Subscribe to the Event Bus for events observed by the adapter
		const observed = bridge.getObservedEvents();
		const unsubs: TUnsub[] = [];
		let currentBatch: TAutomataEventStack<EventType, EventMetaType> | null = null;
		const deliverEmissions = (events: TAutomataEventStack<EventType, EventMetaType>) =>
			this.deliverEmissions(events, currentBatch);
		const unsubscribeEmissions = machine.onEmittedEvents?.(deliverEmissions);
		if (unsubscribeEmissions) unsubs.push(unsubscribeEmissions);

		for (const evt of observed) {
			const handler = ({ event, meta }: TAutomataEventMetaType<EventType, EventMetaType>) => {
				const nextEventsToProcess: TAutomataEventStack<EventType, EventMetaType> = [];

				// 1) Event -> Actions
				// The adapter validates the delivered event and looks up its listener by that ID.
				// A prior subscriber can change the envelope after the bus selects callbacks.
				const actions = bridge.handleEvent(
					{ event, meta } as TAutomataEventMetaType<MachineEvent, EventMetaType>,
				);

				// 2) Actions -> FSM -> Transition -> Emitted Events
				const previousBatch = currentBatch;
				currentBatch = nextEventsToProcess;
				try {
					for (const a of actions) {
						machine.dispatch(a);
						// Older IAutomata implementations delegate transition mapping to the loop.
						if (!unsubscribeEmissions && machine.isEnabled() && !machine.isPaused()) {
							deliverEmissions(bridge.handleTransition(machine.getContext()) ?? []);
						}
					}
				} finally {
					currentBatch = previousBatch;
				}

				return {
					event,
					meta,
					task_id: `event_${String(event)}`,
					result: Promise.resolve(nextEventsToProcess),
				};
			};

			this.bus.subscribe(evt, handler);
			unsubs.push(() => this.bus.unsubscribe(evt, handler));
		}

		this.automata.set(id, { id, unsubs });
		return this;
	}

	/**
	 * Unregisters a previously registered automata.
	 *
	 * Behavior:
	 * - Safely unsubscribes all event bus subscriptions created during registration.
	 * - Removes automata entry from the registry. No-op if not found.
	 *
	 * @param id Automata correlationId passed during registration.
	 * @returns This CoreLoop instance for chaining.
	 */
	public unregisterAutomata(id: string): this {
		const reg = this.automata.get(id);
		if (reg) {
			reg.unsubs.forEach(u => u());
			this.automata.delete(id);
		}
		return this;
	}

	/**
	 * Registers a Source (`IDataSource`). The Source only enqueues packets; the loop pulls them on each
	 * tick (`tick()` -> `drainSource`). The Source is started immediately if the loop is already
	 * running; otherwise it is started by {@link CoreLoop.start}.
	 *
	 * @param src Data Source to register; must expose a non-empty string id.
	 * @throws Error if id is empty or already registered.
	 * @returns This CoreLoop instance for chaining.
	 */
	public registerSource<DataPacketType = unknown>(
		src: IDataSource<EventType, EventMetaType, DataPacketType>,
	): this {
		if (!src.id || src.id.length === 0) {
			throw new Error('Source must provide a non-empty string id');
		}
		const id = src.id;

		if (this.sources.has(id)) {
			throw new Error(`Source with id "${id}" already registered`);
		}

		this.sources.set(id, {
			id,
			src: src as IDataSource<EventType, EventMetaType, any>,
			start: () => src.start(),
			stop: () => src.stop(),
		});

		if (this.started) src.start();

		return this;
	}

	/**
	 * One pump cycle: drain every active Source's `eventEmitter()` into the bus. Public so the loop can
	 * be driven deterministically in tests (or manually) instead of by the clock.
	 */
	public tick(): void {
		this.sources.forEach(s => this.drainSource(s.src));
	}

	/**
	 * Pull every queued event-stack from the source's `eventEmitter()` and publish each event to the
	 * bus. The generator yields `[]` once the queue is empty, which terminates the loop.
	 */
	private drainSource(src: IDataSource<EventType, EventMetaType, any>): void {
		if (!src.isActive()) return;
		const events = src.eventEmitter();
		for (let i = 0; i < CoreLoop.DRAIN_GUARD; i++) {
			const { value } = events.next();
			if (!value || value.length === 0) break;
			for (const event of value) this.publishToBus(event);
		}
	}

	/**
	 * Unregisters a previously registered Source by id.
	 *
	 * Behavior:
	 * - Calls Source.stop() if present.
	 * - Removes the source from the registry. No-op if not found.
	 *
	 * @param id Source identifier assigned on registration.
	 * @returns This CoreLoop instance for chaining.
	 */
	public unregisterSource(id: string): this {
		const reg = this.sources.get(id);
		if (reg) {
			reg.stop();
			this.sources.delete(id);
		}
		return this;
	}

	/**
	 * Registers a `Destination` (`IDataDestination`). Without an `Effect Scheduler`,
	 * explicit bindings subscribe directly to the `Event Bus` for backwards compatibility.
	 * With a scheduler, explicit and wildcard bindings are indexed and invoked only
	 * after a successful `Data Model` change, in `Destination` registration order.
	 *
	 * Follow-up `Events` (if any) are emitted by a paired `Source` (see `createPromiseDataAdapter`),
	 * which the loop pumps on its tick — not via the bus handler's `result`.
	 *
	 * @param dst - `Destination` to register with a non-empty string ID.
	 * @throws Error if id is empty or already registered.
	 * @returns This `CoreLoop` instance for chaining.
	 */
	public registerDestination<
		DataModel extends object | null = object | null,
		DataPacketType extends object = object,
		ResolveResultType = any,
		ErrorType = Error,
	>(
		dst: IDataDestination<EventType, EventMetaType, DataModel, DataPacketType, ResolveResultType, ErrorType>,
	): this {
		if (!dst.id || dst.id.length === 0) {
			throw new Error('Destination must provide a non-empty string id');
		}
		const id = dst.id;

		if (this.destinations.has(id)) throw new Error(`Destination with id "${id}" already registered`);

		const destinationEvents = dst.getBoundEvents();
		// Legacy event-only Destinations subscribe to explicit Events. With a Data
		// Model, CoreLoop invokes both explicit and wildcard triggers after commit.
		const boundEvents = destinationEvents
			.filter((event): event is EventType => event !== null);

		const handler = (raw: TAutomataEventMetaType<EventType, EventMetaType>) => {
			dst.update(raw);
			return {
				event: raw.event,
				meta: raw.meta ?? null,
				task_id: `dst_${id}_${String(raw.event)}`,
				// Synchronous handler: no in-band follow-up. Any response event is emitted later
				// by the destination's paired Data Source, drained by the loop on its tick.
				result: null,
			};
		};

		let subscribed = false;
		const subscribe = () => {
			if (subscribed || this.effectScheduler) return;
			for (const event of boundEvents) this.bus.subscribe(event, handler);
			subscribed = true;
		};
		const unsubscribe = () => {
			if (!subscribed) return;
			for (const event of boundEvents) this.bus.unsubscribe(event, handler);
			subscribed = false;
		};

		subscribe();
		dst.start();

		const registeredDestination: TRegisteredDestination = {
			id,
			order: this.destinationRegistrationOrder++,
			boundEvents: destinationEvents,
			update: (event, model) => dst.update(
				event as TAutomataEventMetaType<EventType, EventMetaType>,
				model as DataModel,
			),
			subscribe,
			unsubscribe,
			start: () => dst.start(),
			stop: () => dst.stop(),
		};
		this.destinations.set(id, registeredDestination);
		this.indexDestination(registeredDestination);
		return this;
	}

	private indexDestination(destination: TRegisteredDestination): void {
		for (const event of destination.boundEvents) {
			if (event === null) {
				this.wildcardDestinations.add(destination);
				continue;
			}

			const indexedDestinations = this.destinationsByEvent.get(event) ?? new Set();
			indexedDestinations.add(destination);
			this.destinationsByEvent.set(event, indexedDestinations);
		}
	}

	private unindexDestination(destination: TRegisteredDestination): void {
		this.wildcardDestinations.delete(destination);
		for (const event of destination.boundEvents) {
			if (event === null) continue;
			const indexedDestinations = this.destinationsByEvent.get(event);
			if (!indexedDestinations) continue;
			indexedDestinations.delete(destination);
			if (indexedDestinations.size === 0) this.destinationsByEvent.delete(event);
		}
	}

	/**
	 * Unregisters a previously registered Destination by id.
	 *
	 * Behavior:
	 * - Unsubscribes the destination's bus handlers and stops it.
	 * - Removes the destination from the registry. No-op if not found.
	 *
	 * @param id Destination identifier assigned on registration.
	 * @returns This CoreLoop instance for chaining.
	 */
	public unregisterDestination(id: string): this {
		const reg = this.destinations.get(id);
		if (reg) {
			reg.unsubscribe();
			reg.stop();
			this.unindexDestination(reg);
			this.destinations.delete(id);
		}
		return this;
	}

	public start(): this {
		if (this.started) return this;
		this.started = true;
		this.destinations.forEach((destination) => {
			destination.subscribe();
			destination.start();
		});
		this.slices.forEach(registered => registered.slice.start());
		this.bus.resume();
		this.sources.forEach(s => s.start());
		return this;
	}

	public stop(): this {
		if (!this.started) return this;
		this.started = false;
		this.bus.pause();
		this.sources.forEach(s => s.stop());
		this.destinations.forEach((destination) => {
			destination.unsubscribe();
			destination.stop();
		});
		this.slices.forEach(registered => registered.slice.stop(false));
		return this;
	}
}
