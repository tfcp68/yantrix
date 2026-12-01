import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { EffectScheduler, EventDictionary, ModelStore, whenModel } from '@yantrix/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { pythonCmd } from './fixtures/python';
import { generateAndSaveFiles } from './fixtures/utils';

interface IModel { count: number; label: string }
type TMeta = Record<number, { amount: number }>;

const ids = {
	adjust: EventDictionary.resolveEvent('adjust'),
	debit: EventDictionary.resolveEvent('debit'),
	reject: EventDictionary.resolveEvent('reject'),
};
const batches: Array<Array<[keyof typeof ids, number]>> = [
	[['adjust', 3], ['adjust', 1]],
	[['debit', 15]], // Predicate misses. Preserve the current object.
	[['debit', 4], ['reject', 0]], // Roll back the previous tentative debit.
	[['debit', 4]], // Same scheduler succeeds after failure.
	[['debit', 0]], // A fresh object with equal content still commits.
];

function runTypeScript() {
	const store = new ModelStore<IModel>({ count: 0, label: 'initial' });
	const observers: IModel[][] = [];
	store.subscribe((next, previous) => observers.push([previous, next]));
	const scheduler = new EffectScheduler<IModel, number, TMeta>({ store });
	scheduler.addMatrix({
		[ids.adjust]: [
			({ meta }, model) => ({ ...model, count: model.count + meta!.amount }),
			(_event, model) => ({ ...model, label: `count:${model.count}` }),
		],
	});
	scheduler.addMatrix({
		[ids.adjust]: [(_event, model) => ({ ...model, count: model.count * 2 })],
		[ids.debit]: [whenModel<IModel, number, TMeta>(
			({ meta }, model) => model.count >= meta!.amount,
			({ meta }, model) => ({ ...model, count: model.count - meta!.amount }),
		)],
		[ids.reject]: [() => { throw new Error('broken effect'); }],
	});
	const rows = batches.map((batch) => {
		const previous = store.get();
		for (const [name, amount] of batch) scheduler.enqueue({ event: ids[name], meta: { amount } });
		expect(store.get()).toBe(previous);
		expect(scheduler.pendingCount).toBe(batch.length);
		let outcome;
		try {
			const result = scheduler.flush();
			expect(result.previousModel).toBe(previous);
			expect(result.model).toBe(store.get());
			outcome = { processed: result.processedEvents, applied: result.appliedEffects, changed: result.changed };
		} catch (error) {
			outcome = { error: (error as Error).message };
		}
		expect(scheduler.pendingCount).toBe(0);
		return { model: store.get(), same: store.get() === previous, observers: observers.length, outcome };
	});
	return { rows, observers };
}

const initial = { count: 0, label: 'initial' };
// First adjust yields (6, count:3). The second therefore records count:7 before doubling to 14.
const adjusted = { count: 14, label: 'count:7' };
const recovered = { count: 10, label: 'count:7' };
const expected = {
	rows: [
		{ model: adjusted, same: false, observers: 1, outcome: { processed: 2, applied: 6, changed: true } },
		{ model: adjusted, same: true, observers: 1, outcome: { processed: 1, applied: 1, changed: false } },
		{ model: adjusted, same: true, observers: 1, outcome: { error: 'broken effect' } },
		{ model: recovered, same: false, observers: 2, outcome: { processed: 1, applied: 1, changed: true } },
		{ model: recovered, same: false, observers: 3, outcome: { processed: 1, applied: 1, changed: true } },
	],
	observers: [[initial, adjusted], [adjusted, recovered], [recovered, recovered]],
};

it('runs ordered model effects, identity and recovery against the TypeScript reference', () => {
	expect(runTypeScript()).toEqual(expected);
});

describe.skipIf(!pythonCmd)('generated Python ModelStore and EffectScheduler', () => {
	const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
	let file: string;
	beforeAll(async () => {
		const input = `stateDiagram-v2
			[*] --> Idle: Init
			Idle --> Idle: Run
			note right of Idle
				+Init
				emit/adjust
				emit/debit
				emit/reject
			end note`;
		file = await generateAndSaveFiles({ input, automataName: 'Ledger', lang: ModuleNames.Python }, 'python_model_effects');
	});

	it('matches TypeScript snapshots and notifications with default and validated frozen stores', () => {
		const output = execFileSync(pythonCmd!, ['-B', path.join(fixtures, 'pythonEffects.py'), file], {
			input: JSON.stringify(batches),
			encoding: 'utf8',
			timeout: 10000,
		});
		expect(JSON.parse(output)).toEqual({ default: expected, frozen: expected });
	});

	it('enforces subscriber, matrix, validation and freezing contracts', () => {
		execFileSync(pythonCmd!, ['-B', path.join(fixtures, 'pythonEffectContracts.py'), file], { timeout: 10000 });
	});
});
