import { createModelFunctions, TReadonlyModel } from '@yantrix/core';

import {
	eventDictionary,
	TInfiniteConstellationsEffectEvent,
	TInfiniteConstellationsEventMeta,
	TInfiniteConstellationsModelTransformers,
} from '../generated/InfiniteConstellations';
import {
	applyNova,
	canCastNova,
	canPlace,
	createInitialGameModel,
	finishTurn,
	placeStone,
	resolveCompletedLines,
	TGameModel,
} from './gameModel';

const selectGame = (model: TReadonlyModel<TGameModel>) => model;
const replaceGame = (_model: TReadonlyModel<TGameModel>, game: TReadonlyModel<TGameModel>) => game;
const eventCoordinate = (value: unknown): number => typeof value === 'number' ? value : Number.NaN;

export function createGameModelTransformers(): TInfiniteConstellationsModelTransformers<TGameModel> {
	const fx = createModelFunctions<TGameModel, TInfiniteConstellationsEffectEvent, TInfiniteConstellationsEventMeta>();
	const placement = fx.forEvent<typeof eventDictionary.stonePlaced>();
	const nova = fx.forEvent<typeof eventDictionary.novaCast>();

	const mayPlace = placement.predicate(selectGame, (event, model) => canPlace(
		model,
		eventCoordinate(event.meta?.x),
		eventCoordinate(event.meta?.y),
	));
	const addStone = placement.transformer(selectGame, replaceGame, (event, model) => placeStone(
		model,
		eventCoordinate(event.meta?.x),
		eventCoordinate(event.meta?.y),
	));
	const scoreLines = placement.transformer(selectGame, replaceGame, (event, model) => resolveCompletedLines(
		model,
		eventCoordinate(event.meta?.x),
		eventCoordinate(event.meta?.y),
	));
	const advanceAfterPlace = placement.transformer(selectGame, replaceGame, (_event, model) => finishTurn(model));

	const mayCastNova = nova.predicate(selectGame, (event, model) => canCastNova(
		model,
		eventCoordinate(event.meta?.x),
		eventCoordinate(event.meta?.y),
	));
	const castNova = nova.transformer(selectGame, replaceGame, (event, model) => applyNova(
		model,
		eventCoordinate(event.meta?.x),
		eventCoordinate(event.meta?.y),
	));
	const reset = fx.transformer(selectGame, replaceGame, () => createInitialGameModel());

	return {
		stonePlaced: placement.when(mayPlace, placement.compose(addStone, scoreLines, advanceAfterPlace)),
		novaCast: nova.when(mayCastNova, castNova),
		gameReset: reset,
	};
}
