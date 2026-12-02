import { TSubscriptionCancelFunction } from './types/index.js';
import { IDataModelStore, IStorageAdapter } from './types/interfaces.js';
import { TStorageAdapterProps } from './types/storage.js';

export type TStorageOperationPhase = 'load' | 'hydrate' | 'select' | 'save';

/** One isolated failure reported by hydration or the `Storage` `Sync Loop`. */
export type TStorageFailure = {
	storageId: string;
	phase: TStorageOperationPhase;
	error: unknown;
};

/** Maps one `Storage` snapshot to and from its owned `Data Model` projection. */
export type TStorageBinding<ModelType extends object, SnapshotType = unknown> = {
	storage: IStorageAdapter<SnapshotType>;
	select: (model: Readonly<ModelType>) => SnapshotType;
	hydrate: (model: Readonly<ModelType>, snapshot: SnapshotType) => ModelType;
};

type TAnyStorageBinding<ModelType extends object> = TStorageBinding<ModelType, any>;

type THydrationAttempt = { ready: boolean; failure?: TStorageFailure };

const hydrationAttempts = Symbol('hydrationAttempts');

/** Tracks the latest hydration of each `Storage` for one `Sync Loop`. */
export class StorageHydrationSession {
	readonly [hydrationAttempts] = new WeakMap<IStorageAdapter<any>, THydrationAttempt>();
}

/** A newer hydration in the same session superseded this call before it returned a `Data Model`. */
export class StorageHydrationSupersededError extends Error {
	constructor(storageId: string) {
		super(`Hydration of Storage "${storageId}" was superseded by a newer attempt`);
		this.name = 'StorageHydrationSupersededError';
	}
}

/** Result of composing all available `Storage` snapshots over an initial model. */
export type TModelHydrationResult<ModelType extends object> = {
	model: ModelType;
	session: StorageHydrationSession;
	loadedStorageIds: string[];
	emptyStorageIds: string[];
	failures: TStorageFailure[];
};

export type TModelHydrationOptions = {
	session?: StorageHydrationSession;
	/** Observer results are ignored. Rejected promises are isolated from persistence. */
	onError?: (failure: TStorageFailure) => unknown;
};

function recordFailure(failures: TStorageFailure[], failure: TStorageFailure, onError?: TModelHydrationOptions['onError']): void {
	failures.push(failure);
	if (!onError) return;
	try {
		void Promise.resolve(onError(failure)).catch(() => {});
	} catch {
		// An error in an observer must not interrupt independent Storages.
	}
}

function assertNonEmptyId(id: string): void {
	if (typeof id !== 'string' || id.length === 0) {
		throw new Error('Storage must provide a non-empty string id');
	}
}

function assertModel(model: unknown): asserts model is object {
	if (typeof model !== 'object' || model === null) {
		throw new TypeError('Storage hydration must return a non-null Data Model object');
	}
}

function assertUniqueBindings<ModelType extends object>(bindings: ReadonlyArray<TAnyStorageBinding<ModelType>>): void {
	const ids = new Set<string>();
	for (const { storage } of bindings) {
		assertNonEmptyId(storage.id);
		if (ids.has(storage.id)) throw new Error(`Duplicate Storage id "${storage.id}"`);
		ids.add(storage.id);
	}
}

/**
 * Polls every Storage concurrently, then composes successful snapshots in
 * registration order so hydration stays deterministic regardless of I/O timing.
 * After a failed load or hydration, the `Sync Loop` skips that `Storage` until
 * an explicit retry succeeds.
 */
export async function hydrateModel<ModelType extends object>(
	initialModel: ModelType,
	bindings: ReadonlyArray<TAnyStorageBinding<ModelType>>,
	{ onError, session = new StorageHydrationSession() }: TModelHydrationOptions = {},
): Promise<TModelHydrationResult<ModelType>> {
	assertModel(initialModel);
	assertUniqueBindings(bindings);

	const loads = await Promise.all(bindings.map(async (binding) => {
		const attempt: THydrationAttempt = { ready: false };
		session[hydrationAttempts].set(binding.storage, attempt);
		try {
			return { ok: true as const, binding, attempt, snapshot: await binding.storage.load() };
		} catch (error) {
			return { ok: false as const, binding, attempt, error };
		}
	}));

	const failures: TStorageFailure[] = [];
	const assertCurrent = () => {
		const stale = loads.find(({ binding, attempt }) => session[hydrationAttempts].get(binding.storage) !== attempt);
		if (!stale) return;
		const error = new StorageHydrationSupersededError(stale.binding.storage.id);
		for (const load of loads) {
			const { binding, attempt } = load;
			if (session[hydrationAttempts].get(binding.storage) !== attempt || attempt.failure) continue;
			// This connector still belongs to the cancelled group. Its snapshot was never applied.
			attempt.failure = {
				storageId: binding.storage.id,
				phase: load.ok ? 'hydrate' : 'load',
				error: load.ok ? error : load.error,
			};
			recordFailure(failures, attempt.failure, onError);
		}
		throw error;
	};
	assertCurrent();

	let model = initialModel;
	const loadedStorageIds: string[] = [];
	const emptyStorageIds: string[] = [];
	for (const load of loads) {
		const { binding, attempt } = load;
		try {
			if (!load.ok) throw load.error;
			if (load.snapshot === null) {
				emptyStorageIds.push(binding.storage.id);
			} else {
				const hydratedModel = binding.hydrate(model, load.snapshot);
				assertModel(hydratedModel);
				model = hydratedModel as ModelType;
				loadedStorageIds.push(binding.storage.id);
			}
		} catch (error) {
			// A mapper can start another hydration before reporting its own failure.
			assertCurrent();
			attempt.failure = { storageId: binding.storage.id, phase: load.ok ? 'hydrate' : 'load', error };
			recordFailure(failures, attempt.failure, onError);
		}
	}

	// User-supplied mappers and error observers may synchronously start a retry.
	assertCurrent();
	for (const { attempt } of loads) attempt.ready = !attempt.failure;
	return { model, session, loadedStorageIds, emptyStorageIds, failures };
}

/**
 * A connector implements `read()`, `write()`, and `remove()`.
 * @see {@link createStorageAdapter}
 */
export abstract class AbstractAgnosticStorageAdapter<SnapshotType = unknown> {
	public readonly id: string;

	constructor({ id }: TStorageAdapterProps) {
		assertNonEmptyId(id);
		this.id = id;
	}

	protected abstract read(): SnapshotType | null | Promise<SnapshotType | null>;
	protected abstract write(snapshot: SnapshotType): void | Promise<void>;
	protected abstract remove(): void | Promise<void>;
}

/** @see {@link IStorageAdapter} */
export type TStorageOperations<SnapshotType> = Pick<IStorageAdapter<SnapshotType>, 'load' | 'save' | 'clear'>;
/** @see {@link AbstractAgnosticStorageAdapter} */
export type TAgnosticStorageConstructor = abstract new (...args: any[]) => AbstractAgnosticStorageAdapter<any>;
/** @see {@link TExtendedStorageAdapter} */
export type TStorageSnapshotOf<Base extends TAgnosticStorageConstructor> =
	InstanceType<Base> extends AbstractAgnosticStorageAdapter<infer SnapshotType> ? SnapshotType : never;

/** @see {@link createStorageAdapter} */
export type TStorageAdapterBase = abstract new<SnapshotType = unknown>(
	props: TStorageAdapterProps,
) => AbstractAgnosticStorageAdapter<SnapshotType> & TStorageOperations<SnapshotType>;

/** @see {@link createStorageAdapter} */
export type TExtendedStorageAdapter<Base extends TAgnosticStorageConstructor> = Pick<Base, keyof Base> & (
	abstract new (...args: ConstructorParameters<Base>) =>
	InstanceType<Base> & TStorageOperations<TStorageSnapshotOf<Base>>
);

/**
 * A connector implements `read()`, `write()`, and `remove()`.
 * `createStorageAdapter()` exposes those operations as the asynchronous `load()`, `save()`, and `clear()` methods of `IStorageAdapter`.
 * Pass a custom agnostic base to retain its constructor options and methods.
 * @see {@link AbstractAgnosticStorageAdapter}
 */
export function createStorageAdapter(): TStorageAdapterBase;
/** Pass a custom agnostic base to retain its constructor options and methods. */
export function createStorageAdapter<Base extends TAgnosticStorageConstructor>(
	Base: Base,
): TExtendedStorageAdapter<Base>;
export function createStorageAdapter(
	Base: TAgnosticStorageConstructor = AbstractAgnosticStorageAdapter,
): TAgnosticStorageConstructor {
	abstract class StorageAdapter extends Base {
		public async load(): Promise<unknown> {
			return this.read();
		}

		public async save(snapshot: unknown): Promise<void> {
			return this.write(snapshot);
		}

		public async clear(): Promise<void> {
			return this.remove();
		}
	}
	return StorageAdapter;
}

export type TStorageSyncLoopProps<ModelType extends object> = {
	store: IDataModelStore<ModelType>;
	session: StorageHydrationSession | null;
	bindings?: ReadonlyArray<TAnyStorageBinding<ModelType>>;
	debounceMs?: number;
	maxWaitMs?: number;
	onError?: TModelHydrationOptions['onError'];
};

/**
 * Independent asynchronous loop that projects committed Data Model snapshots to
 * Storages. Rapid commits are coalesced while an earlier write is in flight.
 */
export class StorageSyncLoop<ModelType extends object> {
	readonly #store: IDataModelStore<ModelType>;
	readonly #session: StorageHydrationSession | null;
	readonly #bindings = new Map<string, TAnyStorageBinding<ModelType>>();
	readonly #lastPersistedProjection = new Map<string, { projection: unknown; hydration?: THydrationAttempt }>();
	readonly #reportedHydrationFailures = new WeakSet<TStorageFailure>();
	readonly #failures: TStorageFailure[] = [];
	readonly #idleWaiters = new Set<() => void>();
	readonly #debounceMs: number;
	readonly #maxWaitMs: number;
	readonly #onError?: TModelHydrationOptions['onError'];

	#unsubscribe: TSubscriptionCancelFunction | null = null;
	#pendingModel: ModelType | null = null;
	#hasPendingModel = false;
	#burstDeadline = 0;
	#drainAt = 0;
	#drainScheduled = false;
	#drainTimer: ReturnType<typeof setTimeout> | null = null;
	#activeWrite: Promise<void> | null = null;
	#flushImmediately = false;

	constructor({
		store,
		session,
		bindings = [],
		debounceMs = 0,
		maxWaitMs = Math.max(debounceMs, 1000),
		onError,
	}: TStorageSyncLoopProps<ModelType>) {
		if (!Number.isFinite(debounceMs) || debounceMs < 0) {
			throw new TypeError('Storage Sync Loop debounce must be a non-negative finite number');
		}
		if (!Number.isFinite(maxWaitMs) || maxWaitMs < debounceMs) {
			throw new TypeError('Storage Sync Loop maxWaitMs must be finite and at least debounceMs');
		}
		if (session === undefined) {
			throw new TypeError('Pass the hydration session, or null for a write-only Storage Sync Loop');
		}
		this.#store = store;
		this.#session = session;
		this.#debounceMs = debounceMs;
		this.#maxWaitMs = maxWaitMs;
		this.#onError = onError;
		for (const binding of bindings) this.addStorage(binding);
	}

	public addStorage<SnapshotType>(binding: TStorageBinding<ModelType, SnapshotType>): TSubscriptionCancelFunction {
		assertNonEmptyId(binding.storage.id);
		if (this.#bindings.has(binding.storage.id)) {
			throw new Error(`Storage with id "${binding.storage.id}" is already registered`);
		}
		this.#bindings.set(binding.storage.id, binding as TAnyStorageBinding<ModelType>);

		return () => {
			if (this.#bindings.get(binding.storage.id) !== binding) return;
			this.#bindings.delete(binding.storage.id);
			this.#lastPersistedProjection.delete(binding.storage.id);
		};
	}

	/** Hydrates the loop's registered `Storage` bindings and returns the `Data Model` for the caller to commit. */
	public async hydrate(initialModel: ModelType = this.#store.get()): Promise<TModelHydrationResult<ModelType>> {
		if (!this.#session) throw new Error('Cannot hydrate a write-only Storage Sync Loop');
		return hydrateModel(initialModel, [...this.#bindings.values()], {
			session: this.#session,
			onError: failure => this.#reportHydrationFailure(failure),
		});
	}

	public start(): this {
		if (this.#unsubscribe) return this;
		this.#unsubscribe = this.#store.subscribe(model => this.requestSync(model));
		return this;
	}

	public async stop(flushPending = true): Promise<void> {
		this.#unsubscribe?.();
		this.#unsubscribe = null;
		if (!flushPending) {
			this.#cancelScheduledDrain();
			this.#pendingModel = null;
			this.#hasPendingModel = false;
			this.#resolveIdleWaiters();
		} else {
			this.#flushImmediately = true;
			this.#cancelScheduledDrain();
			if (this.#hasPendingModel) this.#scheduleDrain();
		}
		await this.whenIdle();
		this.#flushImmediately = false;
	}

	public isRunning(): boolean {
		return this.#unsubscribe !== null;
	}

	/** Schedules a snapshot without waiting for external I/O. */
	public requestSync(model: ModelType = this.#store.get()): this {
		assertModel(model);
		if (this.#debounceMs > 0) {
			const now = performance.now();
			if (!this.#hasPendingModel) this.#burstDeadline = now + this.#maxWaitMs;
			this.#drainAt = Math.min(now + this.#debounceMs, this.#burstDeadline);
		}
		this.#pendingModel = model;
		this.#hasPendingModel = true;
		this.#scheduleDrain();
		return this;
	}

	public getFailures(): ReadonlyArray<TStorageFailure> {
		return [...this.#failures];
	}

	public clearFailures(): this {
		this.#failures.length = 0;
		return this;
	}

	public whenIdle(): Promise<void> {
		if (!this.#hasPendingModel && !this.#drainScheduled && !this.#activeWrite) return Promise.resolve();
		return new Promise(resolve => this.#idleWaiters.add(resolve));
	}

	#scheduleDrain(): void {
		if (this.#activeWrite || this.#drainScheduled) return;
		this.#drainScheduled = true;
		const waitMs = this.#debounceMs > 0 && !this.#flushImmediately ? this.#drainAt - performance.now() : 0;
		if (waitMs > 0) {
			this.#drainTimer = setTimeout(() => {
				this.#drainTimer = null;
				this.#drainScheduled = false;
				// A commit during this wait may have moved the trailing edge.
				this.#scheduleDrain();
			}, Math.min(Math.ceil(waitMs), 2_147_483_647));
			return;
		}
		queueMicrotask(() => {
			if (this.#drainScheduled && this.#drainTimer === null) this.#drain();
		});
	}

	#cancelScheduledDrain(): void {
		if (this.#drainTimer !== null) clearTimeout(this.#drainTimer);
		this.#drainTimer = null;
		this.#drainScheduled = false;
	}

	#drain(): void {
		this.#drainScheduled = false;
		if (this.#activeWrite || !this.#hasPendingModel || !this.#pendingModel) {
			this.#resolveIdleWaiters();
			return;
		}

		const model = this.#pendingModel;
		this.#pendingModel = null;
		this.#hasPendingModel = false;
		const bindings = [...this.#bindings.values()];
		this.#activeWrite = this.#persist(model, bindings).finally(() => {
			this.#activeWrite = null;
			if (this.#hasPendingModel) this.#scheduleDrain();
			else this.#resolveIdleWaiters();
		});
	}

	async #persist(model: ModelType, bindings: ReadonlyArray<TAnyStorageBinding<ModelType>>): Promise<void> {
		await Promise.all(bindings.map(async (binding) => {
			const hydration = this.#session?.[hydrationAttempts].get(binding.storage);
			if (hydration && !hydration.ready) {
				if (hydration.failure) this.#reportHydrationFailure(hydration.failure);
				return;
			}
			let projection: unknown;
			try {
				projection = binding.select(model);
			} catch (error) {
				recordFailure(this.#failures, { storageId: binding.storage.id, phase: 'select', error }, this.#onError);
				return;
			}

			const previous = this.#lastPersistedProjection.get(binding.storage.id);
			if (previous && previous.hydration === hydration && Object.is(previous.projection, projection)) {
				return;
			}

			try {
				await binding.storage.save(projection);
				if (this.#bindings.get(binding.storage.id) === binding) {
					this.#lastPersistedProjection.set(binding.storage.id, { projection, hydration });
				}
			} catch (error) {
				recordFailure(this.#failures, { storageId: binding.storage.id, phase: 'save', error }, this.#onError);
			}
		}));
	}

	#reportHydrationFailure(failure: TStorageFailure): void {
		if (this.#reportedHydrationFailures.has(failure)) return;
		this.#reportedHydrationFailures.add(failure);
		recordFailure(this.#failures, failure, this.#onError);
	}

	#resolveIdleWaiters(): void {
		if (this.#hasPendingModel || this.#drainScheduled || this.#activeWrite) return;
		const waiters = [...this.#idleWaiters];
		this.#idleWaiters.clear();
		for (const resolve of waiters) resolve();
	}
}

export type TVersionedStorageEnvelope = {
	version: number;
	data: unknown;
};

export type TVersionedStorageAdapterProps = {
	storage: IStorageAdapter<TVersionedStorageEnvelope>;
	version: number;
	migrations?: Readonly<Record<number, (snapshot: unknown) => unknown>>;
};

/** Adds schema versioning and ordered migrations to any Storage adapter. */
export class VersionedStorageAdapter<SnapshotType> implements IStorageAdapter<SnapshotType> {
	public readonly id: string;
	readonly #storage: IStorageAdapter<TVersionedStorageEnvelope>;
	readonly #version: number;
	readonly #migrations: Readonly<Record<number, (snapshot: unknown) => unknown>>;

	constructor({ storage, version, migrations = {} }: TVersionedStorageAdapterProps) {
		if (!Number.isInteger(version) || version < 1) throw new TypeError('Storage version must be a positive integer');
		this.id = storage.id;
		this.#storage = storage;
		this.#version = version;
		this.#migrations = migrations;
	}

	#validateEnvelope(envelope: TVersionedStorageEnvelope | null): void {
		if (envelope === null) return;
		if (!Number.isInteger(envelope.version) || envelope.version < 1) {
			throw new TypeError(`Storage "${this.id}" contains an invalid version envelope`);
		}
		if (envelope.version > this.#version) {
			throw new Error(`Storage "${this.id}" snapshot is newer than supported version ${this.#version}`);
		}
		for (let version = envelope.version; version < this.#version; version++) {
			if (!this.#migrations[version]) throw new Error(`Storage "${this.id}" is missing migration from version ${version}`);
		}
	}

	public async load(): Promise<SnapshotType | null> {
		const envelope = await this.#storage.load();
		if (envelope === null) return null;
		this.#validateEnvelope(envelope);
		let data = envelope.data;
		for (let version = envelope.version; version < this.#version; version++) {
			data = this.#migrations[version]!(data);
		}
		return data as SnapshotType;
	}

	public async save(snapshot: SnapshotType): Promise<void> {
		const next = { version: this.#version, data: snapshot };
		if (this.#storage.saveConditionally) {
			return this.#storage.saveConditionally(next, current => this.#validateEnvelope(current));
		}
		// Without an atomic write, another client can upgrade the snapshot between this check and save.
		this.#validateEnvelope(await this.#storage.load());
		await this.#storage.save(next);
	}

	public async clear(): Promise<void> {
		await this.#storage.clear();
	}
}
