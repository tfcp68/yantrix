import {
	CoreLoop,
	createDataDestinationAdapter,
	EffectScheduler,
	hydrateModel,
	IStorageAdapter,
	ModelStore,
	NamedDataDestination,
	StorageSyncLoop,
	TModelHydrationResult,
	TStorageBinding,
	TStorageFailure,
} from '@yantrix/core';

import {
	createInitialGameModel,
	hydrateGameSnapshot,
	TGameModel,
	TGameSnapshot,
	toGameSnapshot,
} from '../domain/gameModel';
import { createGameModelTransformers } from '../domain/modelTransformers';
import {
	createInfiniteConstellationsSlice,
	eventDictionary,
	TInfiniteConstellationsEvent as TGameEvent,
	TInfiniteConstellationsEventMeta as TGameEventMeta,
} from '../generated/InfiniteConstellations';
import { GameCommandSource } from './GameCommandSource';

type TRenderPacket = { model: TGameModel };

const GameRenderDestination = createDataDestinationAdapter<
	TGameEvent,
	TGameEventMeta,
	TGameModel,
	TRenderPacket,
	void
>()(NamedDataDestination<TRenderPacket, void>);

export type TCreateGameApplicationOptions = {
	storage: IStorageAdapter<TGameSnapshot>;
	render?: (model: Readonly<TGameModel>) => void;
	persistenceDebounceMs?: number;
	onStorageError?: (failure: TStorageFailure) => void;
	developmentChecks?: boolean;
};

export type TGameApplication = {
	store: ModelStore<TGameModel>;
	loop: CoreLoop<TGameEvent, TGameEventMeta, TGameModel>;
	commands: GameCommandSource;
	persistence: StorageSyncLoop<TGameModel>;
	hydration: TModelHydrationResult<TGameModel>;
	flushCommands: () => Promise<void>;
	dispose: () => Promise<void>;
};

export async function createGameApplication({
	storage,
	render,
	persistenceDebounceMs = 40,
	onStorageError,
	developmentChecks = true,
}: TCreateGameApplicationOptions): Promise<TGameApplication> {
	const binding: TStorageBinding<TGameModel, TGameSnapshot> = {
		storage,
		select: toGameSnapshot,
		hydrate: hydrateGameSnapshot,
	};
	const hydration = await hydrateModel(createInitialGameModel(), [binding], { onError: onStorageError });

	const store = new ModelStore(hydration.model, {
		development: developmentChecks
			? { freeze: true, validateSerializable: true }
			: undefined,
	});
	const scheduler = new EffectScheduler<TGameModel, TGameEvent, TGameEventMeta>({ store });
	const loop = new CoreLoop<TGameEvent, TGameEventMeta, TGameModel>({ effectScheduler: scheduler });
	const slice = createInfiniteConstellationsSlice<TGameModel, TGameEventMeta>(createGameModelTransformers());
	const commands = new GameCommandSource();
	const persistence = new StorageSyncLoop({
		store,
		session: hydration.session,
		bindings: [binding],
		debounceMs: persistenceDebounceMs,
		onError: onStorageError,
	});

	loop.registerSlice(slice);
	loop.registerSource(commands);
	if (render) {
		const destination = new GameRenderDestination({
			id: 'infinite-constellations-render',
			resolver: async packet => render(packet.model),
		});
		destination.createTrigger([
			eventDictionary.stonePlaced,
			eventDictionary.novaCast,
			eventDictionary.gameReset,
		], (_event, model) => model ? { model } : null);
		loop.registerDestination(destination);
	}
	loop.start();
	persistence.start();

	async function flushCommands(): Promise<void> {
		commands.drain(() => loop.tick());
		await loop.whenIdle();
	}

	let disposal: Promise<void> | undefined;
	async function shutdown(): Promise<void> {
		try {
			await flushCommands();
		} finally {
			loop.unregisterSource(commands.id);
			loop.unregisterSlice(slice.id);
			loop.stop();
			await persistence.stop(true);
		}
	}

	return {
		store,
		loop,
		commands,
		persistence,
		hydration,
		flushCommands,
		dispose: () => {
			commands.stopAcceptingCommands();
			return disposal ??= Promise.resolve().then(shutdown);
		},
	};
}
