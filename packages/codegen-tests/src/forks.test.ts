import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { randomInteger } from '@yantrix/utils';
import { beforeEach, describe, expect, it } from 'vitest';
import templates from './fixtures/forksTemplates';
import { pythonCmd } from './fixtures/python';
import { generateAndSave } from './fixtures/utils';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const getGeneratedFixturePath = (name: string) => path.resolve(dirname, 'fixtures/generated', name);

const nestedForkDiagram = `stateDiagram-v2
[*] --> Idle: Reset
state outer <<choice>>
state inner <<choice>>
state deep <<choice>>
Idle --> outer: Route
outer --> Otherwise
outer --> inner: outerGuard($outer)
outer --> Later: laterGuard($later)
inner --> Hit: innerGuard($inner)
inner --> deep: secondGuard($second)
deep --> SecondHit: deepGuard($deep)
state shared <<choice>>
state selected <<choice>>
Idle --> shared: Shared
shared --> selected: outerGuard($outer)
shared --> Hit
selected --> Hit: innerGuard($inner)
state gate <<choice>>
state empty <<choice>>
Idle --> gate: EmptyBranch
gate --> empty: outerGuard($outer)
gate --> Later: laterGuard($later)
gate --> Otherwise
Idle --> empty: DirectEmpty
${['Idle', 'Hit', 'SecondHit', 'Later', 'Otherwise'].map(state => `note right of ${state}
${state === 'Idle' ? '+Init' : ''}
#{visits} <= inc(#visits = 0)
emit/entered
end note`).join('\n')}`;

// A matched outer branch owns the result, even if its inner choice has no matching edge.
const nestedForkCases = [
	{ action: 'Route', matching: ['outer', 'later'], state: 'Idle', guards: ['outer', 'inner', 'second'] },
	{ action: 'Route', matching: ['outer'], state: 'Idle', guards: ['outer', 'inner', 'second'] },
	{ action: 'Route', matching: ['outer', 'inner', 'later'], state: 'Hit', guards: ['outer', 'inner'] },
	{ action: 'Route', matching: ['outer', 'second', 'later'], state: 'Idle', guards: ['outer', 'inner', 'second', 'deep'] },
	{
		action: 'Route',
		matching: ['outer', 'second', 'deep', 'later'],
		state: 'SecondHit',
		guards: ['outer', 'inner', 'second', 'deep'],
	},
	{ action: 'Route', matching: ['inner', 'later'], state: 'Later', guards: ['outer', 'later'] },
	{ action: 'Route', matching: ['inner'], state: 'Otherwise', guards: ['outer', 'later'] },
	{ action: 'Shared', matching: ['outer'], state: 'Idle', guards: ['outer', 'inner'] },
	{ action: 'Shared', matching: ['outer', 'inner'], state: 'Hit', guards: ['outer', 'inner'] },
	{ action: 'Shared', matching: ['inner'], state: 'Hit', guards: ['outer'] },
	{ action: 'EmptyBranch', matching: ['outer', 'later'], state: 'Idle', guards: ['outer'] },
	{ action: 'EmptyBranch', matching: ['later'], state: 'Later', guards: ['outer', 'later'] },
	{ action: 'EmptyBranch', matching: [], state: 'Otherwise', guards: ['outer', 'later'] },
	{ action: 'DirectEmpty', matching: [], state: 'Idle', guards: [] },
];

async function runNestedForks(file: string) {
	const mod = await import(file);
	const guards: string[] = [];
	for (const name of ['outer', 'inner', 'second', 'deep', 'later']) {
		mod.functionDictionary.register(`${name}Guard`, (value: boolean | null) => {
			guards.push(name);
			return value === true;
		});
	}
	const states = new Map(Object.entries(mod.statesDictionary).map(([name, id]) => [id, name]));
	return nestedForkCases.map(({ action, matching }) => {
		const machine = mod.NestedFork ? new mod.NestedFork() : mod.createNestedFork();
		let emissions = 0;
		machine.onEmittedEvents((events: unknown[]) => {
			emissions += events.length;
		});
		guards.length = 0;
		const payload = Object.fromEntries(matching.map(name => [name, true]));
		const { state, context } = machine.dispatch({ action: mod.actionsDictionary[action], payload });
		return { state: states.get(state), context, emissions, guards: [...guards] };
	});
}

describe.each([
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.TypeScript, 'ts'],
	[ModuleNames.PureJavaScript, 'js'],
	[ModuleNames.PureTypeScript, 'js'],
	[ModuleNames.Python, 'py'],
] as const)('nested forks in %s', (lang, ext) => {
	it.skipIf(lang === ModuleNames.Python && !pythonCmd)('commits to a nested fork branch', async () => {
		const fixture = `nested_fork_${lang}`;
		await generateAndSave({ input: nestedForkDiagram, automataName: 'NestedFork', lang }, fixture);
		const file = getGeneratedFixturePath(`${fixture}_generated.${ext}`);
		const actual = lang === ModuleNames.Python
			? JSON.parse(execFileSync(pythonCmd!, [path.resolve(dirname, 'fixtures/nestedForks.py'), file], {
				input: JSON.stringify(nestedForkCases),
				timeout: 10000,
				encoding: 'utf8',
			}))
			: await runNestedForks(file);
		expect(actual).toStrictEqual(nestedForkCases.map(({ state, guards }) => ({
			state,
			context: { visits: state === 'Idle' ? 1 : 2 },
			emissions: state === 'Idle' ? 0 : 1,
			guards,
		})));
	});
});

describe('forks', () => {
	describe('branch precedence in generated TypeScript', async () => {
		const input = `stateDiagram-v2
[*] --> Idle
note right of Idle: +Init
state direct <<choice>>
state outer <<choice>>
state inner <<choice>>
Idle --> direct: Direct (value)
Idle --> outer: Nested (value, innerValue)
direct --> DirectDefault
direct --> Positive: isPositive($value)
direct --> Greater: isGreater($value, 0)
outer --> OuterDefault
outer --> inner: isPositive($value)
outer --> Greater: isGreater($value, 0)
inner --> InnerDefault
inner --> InnerPositive: isPositive($innerValue)
inner --> Greater: isGreater($innerValue, 0)`;
		await generateAndSave({ input, automataName: 'OrderedFork', lang: ModuleNames.TypeScript }, 'fork_ordered');
		const { OrderedFork, actionsDictionary, statesDictionary } = await import(getGeneratedFixturePath('fork_ordered_generated.ts'));

		it.each([
			['Direct', 2, 0, 'Positive'],
			['Direct', 0, 0, 'DirectDefault'],
			['Nested', 2, 2, 'InnerPositive'],
			['Nested', 2, 0, 'InnerDefault'],
			['Nested', 0, 2, 'OuterDefault'],
		] as const)('%s with value %i and innerValue %i enters %s', (action, value, innerValue, expected) => {
			const machine = new OrderedFork();
			machine.dispatch({ action: actionsDictionary[action], payload: { value, innerValue } });
			expect(machine.state).toBe(statesDictionary[expected]);
		});
	});

	describe('default', async () => {
		await generateAndSave({ input: templates.defaultFork, automataName: 'DefaultFork', lang: ModuleNames.JavaScript }, `fork_defaultFork`);
		const { DefaultFork, actionsDictionary, statesDictionary } = await import(
			getGeneratedFixturePath('fork_defaultFork_generated.js')
		);

		let automata: typeof DefaultFork;
		const defaultCounterValue = 10;

		beforeEach(() => {
			automata = new DefaultFork();
			if (automata && actionsDictionary && statesDictionary) {
				const queue = [
					{
						action: actionsDictionary.START,
						payload: { counter: defaultCounterValue },
					},

				];
				automata.setActionQueue(queue);
				automata.consumeAction(queue.length);
			}
		});

		it('init', () => {
			expect(automata).toBeDefined();
			expect(actionsDictionary).toBeDefined();
			expect(statesDictionary).toBeDefined();
		});

		it('automata is in working state', () => {
			expect(automata.state).toBe(statesDictionary.WORKING);
		});

		it('transition into END state if condition is TRUE', () => {
			const value = randomInteger(defaultCounterValue + 1, 1000);
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});
			expect(automata.state).toBe(statesDictionary.END);
		});

		it('transition back into WORKING state if condition is FALSE', () => {
			const value = randomInteger(0, defaultCounterValue);
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});
			expect(automata.state).toBe(statesDictionary.WORKING);
		});

		it('state reducer is invoked when transitioning to the same state after the fork', () => {
			const value = randomInteger(0, defaultCounterValue);
			const prev = automata.context.counter;
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});

			expect(automata.state).toBe(statesDictionary.WORKING);
			expect(automata.context.counter).toBe(prev - value);
		});
	});

	describe('fork with no default path', async () => {
		await generateAndSave({ input: templates.noDefaultPathFork, automataName: 'NoDefaultPathFork', lang: ModuleNames.JavaScript }, `fork_noDefaultPathFork`);
		const { NoDefaultPathFork, actionsDictionary, statesDictionary } = await import(
			getGeneratedFixturePath('fork_noDefaultPathFork_generated.js')
		);

		let automata: typeof NoDefaultPathFork;
		const defaultCounterValue = 10;

		beforeEach(() => {
			automata = new NoDefaultPathFork();
			if (automata && actionsDictionary && statesDictionary) {
				const queue = [
					{
						action: actionsDictionary.START,
						payload: { counter: defaultCounterValue },
					},
					{
						action: actionsDictionary['[-]'],
						payload: { value: 0 },
					},
				];
				automata.setActionQueue(queue);
				automata.consumeAction(queue.length);
			}
		});

		it('init', () => {
			expect(automata).toBeDefined();
			expect(actionsDictionary).toBeDefined();
			expect(statesDictionary).toBeDefined();
		});

		it('automata is in working state', () => {
			expect(automata.state).toBe(statesDictionary.WORKING);
		});

		it('transition into State1 state if isGreater is TRUE', () => {
			const value = randomInteger(defaultCounterValue + 1, 1000);
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});
			expect(automata.state).toBe(statesDictionary.State1);
		});

		it('transition into State2 state if isZero is TRUE', () => {
			const value = 0;
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});
			expect(automata.state).toBe(statesDictionary.State2);
		});

		it('staying in WORKING state if no condition is TRUE', () => {
			const value = randomInteger(-100, -1);
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});
			expect(automata.state).toBe(statesDictionary.WORKING);
		});

		it('state reducer is NOT invoked when staying on the same state', () => {
			const expected = automata.context.counter;
			const value = randomInteger(-100, -1);

			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});

			expect(automata.state).toBe(statesDictionary.WORKING);
			expect(automata.context.counter).toBe(expected);
		});
	});

	describe('fork that leads into another fork', async () => {
		await generateAndSave({ input: templates.forkIntoFork, automataName: 'ForkIntoFork', lang: ModuleNames.JavaScript }, `fork_forkIntoFork`);
		const { ForkIntoFork, actionsDictionary, statesDictionary } = await import(
			getGeneratedFixturePath('fork_forkIntoFork_generated.js')
		);

		let automata: typeof ForkIntoFork;
		const defaultCounterValue = 10;

		beforeEach(() => {
			automata = new ForkIntoFork();
			if (automata && actionsDictionary && statesDictionary) {
				const queue = [
					{
						action: actionsDictionary.START,
						payload: { counter: defaultCounterValue },
					},

				];
				automata.setActionQueue(queue);
				automata.consumeAction(queue.length);
			}
		});

		it('init', () => {
			expect(automata).toBeDefined();
			expect(actionsDictionary).toBeDefined();
			expect(statesDictionary).toBeDefined();
		});

		it('automata is in working state', () => {
			expect(automata.state).toBe(statesDictionary.WORKING);
		});

		it('transition into State1 state if isGreater is TRUE', () => {
			const value = randomInteger(defaultCounterValue + 1, 1000);
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});
			expect(automata.state).toBe(statesDictionary.State1);
		});

		it('transition into State2 state if isGreater is FALSE, and isPositive is TRUE', () => {
			const value = randomInteger(1, defaultCounterValue - 1);
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});
			expect(automata.state).toBe(statesDictionary.State2);
		});

		it('transition back into WORKING state as a default path for the second fork, if isGreater and isPositive are FALSE', () => {
			const value = randomInteger(-100, -1);
			automata.dispatch({
				action: actionsDictionary.REDUCE,
				payload: { value },
			});
			expect(automata.state).toBe(statesDictionary.WORKING);
		});
	});

	describe('fork with duplicate default paths is not generated', async () => {
		await expect(generateAndSave({ input: templates.multipleDefaultPathsFork, automataName: 'MultipleDefaultPathsFork', lang: ModuleNames.JavaScript }, `fork_multipleDefaultPathsFork`))
			.rejects
			.toThrow('Duplicate default path encountered');
	});
});
