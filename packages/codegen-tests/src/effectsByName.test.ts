import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { CoreLoop, EffectScheduler, EventDictionary, ModelStore } from '@yantrix/core';
import { expect, it } from 'vitest';
import { checkConsumerTypes } from './fixtures/guideDiagrams';
import { generateAndSave, saveFile } from './fixtures/utils';

const generated = fileURLToPath(new URL('./fixtures/generated', import.meta.url));

const gameDiagram = `stateDiagram-v2
	[*] --> Playing: Init
	Playing --> Won: Finish
	Won --> Reset: Restart
	Reset --> Playing: Replay
	note right of Playing
		+Init
	end note
	note right of Won
		#{mode} <= $mode
		emit/RoundWon ($mode=#mode)
	end note
	note right of Reset
		#{reason} <= $reason
		emit/GameReset ($reason=#reason)
	end note`;

it('infers per-Event metadata for name-keyed Effect Matrices', async () => {
	await generateAndSave({ input: gameDiagram, automataName: 'Game', lang: ModuleNames.TypeScript }, 'effects_by_name_game');
	saveFile('effects_by_name_consumer', `
		import type { TEffectMatrixEntry } from '@yantrix/core';
		import {
			eventDictionary, eventNames, resolveGameEffectMatrix,
			type TGameEffectsByName, type TGameEventMeta,
		} from './effects_by_name_game_generated.js';

		type TModel = { log: string[] };
		type TEqual<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
		type TWonMeta = TGameEventMeta[typeof eventDictionary.RoundWon] | null;
		type TResetMeta = TGameEventMeta[typeof eventDictionary.GameReset] | null;

		const keep = (_event: unknown, model: Readonly<TModel>) => model;
		const onWin: TEffectMatrixEntry<TModel, typeof eventDictionary.RoundWon, TGameEventMeta> = (event, model) => ({
			log: [...model.log, String(event.meta?.mode)],
		});

		const byConstant = {
			[eventNames.RoundWon]: [
				(event, model) => {
					const exact: TEqual<typeof event.meta, TWonMeta> = true;
					void exact;
					// @ts-expect-error reason belongs to GameReset.
					void event.meta?.reason;
					return model;
				},
				onWin,
				keep,
			],
		} satisfies TGameEffectsByName<TModel>;

		const byName = {
			RoundWon: [onWin],
			GameReset: [
				(event, model) => {
					const exact: TEqual<typeof event.meta, TResetMeta> = true;
					void exact;
					// @ts-expect-error mode belongs to RoundWon.
					void event.meta?.mode;
					return model;
				},
				keep,
			],
		} as const satisfies TGameEffectsByName<TModel>;

		const misspelled = {
			// @ts-expect-error RoundWin is not a declared Event.
			RoundWin: [keep],
		} satisfies TGameEffectsByName<TModel>;

		const wrongKey = {
			// @ts-expect-error onWin is bound to RoundWon.
			GameReset: [onWin],
		} satisfies TGameEffectsByName<TModel>;

		export const matrices = [
			resolveGameEffectMatrix(byConstant),
			resolveGameEffectMatrix(byName),
		];
		void misspelled;
		void wrongKey;
	`, 'ts');
	checkConsumerTypes([path.join(generated, 'effects_by_name_consumer_generated.ts')], 'effects by name consumer');
}, 20000);

it('runs name-keyed handlers in array order with the emitted metadata', async () => {
	await generateAndSave({ input: gameDiagram, automataName: 'Game', lang: ModuleNames.TypeScript }, 'effects_by_name_game');
	const { default: Game, eventNames, resolveGameEffectMatrix } = await import(
		path.join(generated, 'effects_by_name_game_generated.ts')
	);
	const store = new ModelStore({ log: [] as string[] });
	const append = (label: string) => (event: { meta: Record<string, unknown> | null }, model: { log: string[] }) =>
		({ log: [...model.log, `${label}:${Object.values(event.meta ?? {}).join()}`] });
	const scheduler = new EffectScheduler({
		store,
		matrices: [resolveGameEffectMatrix({
			[eventNames.RoundWon]: [append('first'), append('second')],
			GameReset: [append('reset')],
		})],
	});
	const game = new Game();
	const loop = new CoreLoop({ effectScheduler: scheduler });
	loop.registerAutomata(game).start();
	try {
		game.dispatch(Game.createAction('Finish', { mode: 'ranked' }));
		await loop.whenIdle();
		game.dispatch(Game.createAction('Restart', { reason: 'timeout' }));
		await loop.whenIdle();
		expect(store.get().log).toEqual(['first:ranked', 'second:ranked', 'reset:timeout']);
	} finally {
		loop.stop();
	}
	expect(() => resolveGameEffectMatrix({ RoundWin: [append('x')] })).toThrow(TypeError);
	expect(() => resolveGameEffectMatrix({ RoundWon: [null] })).toThrow(TypeError);
}, 20000);

async function generateEmitter(event: string, lang: typeof ModuleNames.JavaScript | typeof ModuleNames.TypeScript, ext: 'js' | 'ts') {
	const fixture = `effects_by_name_${event}_${ext}`;
	const input = `stateDiagram-v2
		[*] --> Idle: Init
		Idle --> Done: Go
		note right of Idle
			+Init
		end note
		note right of Done
			emit/${event}
			emit/shared
		end note`;
	await generateAndSave({ input, automataName: `Emit${event}`, lang }, fixture);
	return import(path.join(generated, `${fixture}_generated.${ext}`));
}

it.each([
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.TypeScript, 'ts'],
] as const)('routes colliding and shared names across separately generated modules in %s', async (lang, ext) => {
	// Aa and BB have the same initial hash.
	const first = await generateEmitter('Aa', lang, ext);
	const second = await generateEmitter('BB', lang, ext);
	expect(first.eventDictionary.Aa).not.toBe(second.eventDictionary.BB);
	expect([first.eventDictionary.Aa, second.eventDictionary.BB])
		.toEqual(EventDictionary.getEventValues({ keys: ['Aa', 'BB'] }));

	const store = new ModelStore({ left: 0, right: 0, sharedLeft: 0, sharedRight: 0 });
	type TModel = ReturnType<typeof store.get>;
	const increment = (field: keyof TModel) => (_event: unknown, model: TModel) =>
		({ ...model, [field]: model[field] + 1 });
	const scheduler = new EffectScheduler({
		store,
		matrices: [
			first.resolveEmitAaEffectMatrix({ Aa: [increment('left')], shared: [increment('sharedLeft')] }),
			second.resolveEmitBBEffectMatrix({ BB: [increment('right')], shared: [increment('sharedRight')] }),
		],
	});
	const { default: Left } = first;
	const { default: Right } = second;
	const left = new Left();
	const right = new Right();
	const loop = new CoreLoop({ effectScheduler: scheduler });
	loop.registerAutomata(left);
	loop.registerAutomata(right);
	loop.start();
	try {
		left.dispatch(Left.createAction('Go', {}));
		await loop.whenIdle();
		expect(store.get()).toEqual({ left: 1, right: 0, sharedLeft: 1, sharedRight: 1 });
		right.dispatch(Right.createAction('Go', {}));
		await loop.whenIdle();
		expect(store.get()).toEqual({ left: 1, right: 1, sharedLeft: 2, sharedRight: 2 });
	} finally {
		loop.stop();
	}
}, 20000);
