import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { BasicActionDictionary } from '@yantrix/core';
import { describe, expect, it, vi } from 'vitest';
import { pythonCmd } from './fixtures/python';
import { generateAndSave } from './fixtures/utils';

const entryFunctions = '$stateName=_currentStateName(), $stateId=_currentStateId(), $actionName=_currentActionName(), $actionId=_currentActionId(), $cycle=_currentCycle()';

const diagram = `stateDiagram-v2
[*] --> Idle: Init
Idle --> First: Go
Done --> First: Go
Done --> First: Again
First --> Second: [-]
state finish <<choice>>
Second --> finish: [-]
finish --> Done: isLess(#marker,20)
finish --> Idle: isGreater(#marker,20)
note right of Idle
+Init
#{marker} <= add(0,0)
emit/boot ($born=inc(0))
subscribe/inspect Go ($name=_currentActionName(), $id=_currentActionId())
end note
note right of First
+ByPass
#{marker} <= $marker
emit/enteredFirst ($marker, ${entryFunctions}) <= #{marker}
emit/anotherFirst ($marker, ${entryFunctions}) <= #{marker}
end note
note right of Second
+ByPass
#{marker} <= add(#marker,10)
emit/enteredSecond ($marker, ${entryFunctions}) <= #{marker}
end note
note right of Done
#{marker} <= add(#marker,10)
emit/finished ($marker, ${entryFunctions}) <= #{marker}
end note`;

const loop = `stateDiagram-v2
[*] --> Idle: Init
Idle --> Ready: Prepare
Done --> Ready: Prepare
Ready --> Walk: Run
state check <<choice>>
Walk --> check: [-]
check --> Walk: isLess(#count,#stop)
check --> Done: isEqual(#count,#finish)
note right of Idle
+Init
#{count,entryEpoch} <= add(0,0), _currentEpoch()
end note
note right of Ready
#{count} <= add(0,0)
end note
note right of Walk
+ByPass
#{count,stop,finish} <= inc(#count), coalesce($stop,#stop), coalesce($finish,#finish)
#{entryEpoch} <= _currentEpoch()
emit/visit ($count) <= #{count}
end note`;

// Pure targets keep [-] out of the public dispatch dictionary. Resolve expected numeric IDs independently.
const actions = new BasicActionDictionary();
actions.addActions({ keys: ['Go', 'Again', '[-]'] });
const actionIds = actions.getDictionary();

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));

type TEventValue = {
	event: number;
	meta: { marker: number; stateName: string; stateId: number; actionName: string; actionId: number; cycle: number };
};
type TEntry = [
	event: string,
	marker: number,
	stateName: string,
	stateFromId: string,
	actionName: string,
	actionId: number,
	cycle: number,
];
type TSnapshot = { state: string; marker: number };
type TBatch = { entries: TEntry[]; visible: TSnapshot };

async function runJavaScript(file: string) {
	const mod = await import(file);
	const functions = vi.spyOn(mod.functionDictionary, 'get');
	const [bus, machines, cleanup] = mod.createEventBus('chain', { machine: mod.Chain ?? mod.createChain });
	const ranBootEmitter = functions.mock.calls.some(([name]) => name === 'inc');
	functions.mockRestore();
	const machine = machines.machine;
	const eventNames = new Map(Object.entries(mod.eventDictionary).map(([name, id]) => [id, name]));
	const stateNames = new Map(Object.entries(mod.statesDictionary).map(([name, id]) => [id, name]));
	const snapshot = (): TSnapshot => {
		const { state, context } = machine.getContext();
		return { state: stateNames.get(state)!, marker: context.marker };
	};
	const entry = ({ event, meta }: TEventValue): TEntry => [
		eventNames.get(event)!,
		meta.marker,
		meta.stateName,
		stateNames.get(meta.stateId)!,
		meta.actionName,
		meta.actionId,
		meta.cycle,
	];
	const batches: TBatch[] = [];
	const deliveries: TEntry[] = [];
	const unsubscribe = machine.onEmittedEvents((events: TEventValue[]) => {
		batches.push({ entries: events.map(entry), visible: snapshot() });
	});
	const go = (marker: number, action = 'Go') => machine.dispatch({ action: mod.actionsDictionary[action], payload: { marker } });
	try {
		for (const id of eventNames.keys()) bus.subscribe(id, (event: TEventValue) => deliveries.push(entry(event)));
		go(4);
		await bus.whenIdle?.();
		const [inspection] = machine.eventAdapter.handleEvent({ event: mod.eventDictionary.inspect, meta: {} });
		machine.pause();
		go(6);
		go(8, 'Again');
		await bus.whenIdle?.();
		const paused = { ...snapshot(), batches: batches.length, deliveries: deliveries.length };
		machine.resume();
		await bus.whenIdle?.();
		go(10); // Neither branch matches the marker of 20 in Second.
		await bus.whenIdle?.();
		return { ranBootEmitter, inspected: inspection.payload, paused, batches, deliveries };
	} finally {
		unsubscribe();
		cleanup();
	}
}

function entries(marker: number, cycle: number, action = 'Go'): TEntry[] {
	return [
		['enteredFirst', marker, 'First', 'First', action, actionIds[action]!, cycle],
		['anotherFirst', marker, 'First', 'First', action, actionIds[action]!, cycle],
		['enteredSecond', marker + 10, 'Second', 'Second', '[-]', actionIds['[-]']!, cycle],
		['finished', marker + 20, 'Done', 'Done', '[-]', actionIds['[-]']!, cycle],
	];
}

// Keep Prepare queued for the first Run. A failed Run must leave Prepare available for the retry.
const loopCommands = [
	'pause',
	{ name: 'Prepare' },
	'disable',
	'resume',
	'enable',
	{ name: 'Run', stop: 514, finish: 514 }, // A finite overrun keeps a missing guard from hanging Vitest.
	{ name: 'Run', stop: 512, finish: 512 }, // Hop 512 exits the loop.
	{ name: 'Prepare' },
	{ name: 'Run', stop: 513, finish: 0 }, // No choice matches after hop 512.
] as const;

async function runLoop(file: string) {
	const mod = await import(file);
	const machine = mod.Loop ? new mod.Loop() : mod.createLoop();
	const stateNames = new Map(Object.entries(mod.statesDictionary).map(([name, id]) => [id, name]));
	const batches: number[][] = [];
	const unsubscribe = machine.onEmittedEvents((events: { meta: { count: number } }[]) => {
		batches.push(events.map(event => event.meta.count));
	});
	const results = [];
	try {
		for (const command of loopCommands) {
			if (typeof command === 'string') {
				machine[command]();
				continue;
			}
			const { name, ...payload } = command;
			const action = { action: mod.actionsDictionary[name], payload };
			if (name === 'Prepare') {
				machine.dispatch(action);
				continue;
			}
			let error = null;
			try {
				machine.dispatch(action);
			} catch (cause) {
				error = String(cause);
			}
			const { state, context } = machine.getContext();
			results.push({
				error,
				state: stateNames.get(state),
				count: context.count,
				entryEpoch: context.entryEpoch,
				action: machine.lastAction,
				cycle: machine.currentCycle,
				epoch: mod.getEpoch(),
				batches: batches.splice(0),
			});
		}
		return results;
	} finally {
		unsubscribe();
	}
}

describe.each([
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.TypeScript, 'ts'],
	[ModuleNames.PureJavaScript, 'js'],
	[ModuleNames.PureTypeScript, 'js'],
	[ModuleNames.Python, 'py'],
] as const)('%s bypass chain', (lang, extension) => {
	it.skipIf(lang === ModuleNames.Python && !pythonCmd).each(['fifo', 'lifo'] as const)('emits entry metadata after commit in %s order', async (order) => {
		const name = `bypass_events_${lang.replaceAll('-', '_')}_${order}`;
		await generateAndSave({ input: diagram, automataName: 'Chain', lang, eventBusOrder: order }, name);
		const file = path.join(fixtures, 'generated', `${name}_generated.${extension}`);
		const observed = lang === ModuleNames.Python
			? JSON.parse(execFileSync(pythonCmd!, ['-B', path.join(fixtures, 'bypassEvents.py'), file], {
				encoding: 'utf8',
				timeout: 10000,
			}))
			: await runJavaScript(file);
		const batches = [
			{ entries: entries(4, 1), visible: { state: 'Done', marker: 24 } },
			{ entries: [...entries(6, 2), ...entries(8, 2, 'Again')], visible: { state: 'Done', marker: 28 } },
			{ entries: entries(10, 2).slice(0, 3), visible: { state: 'Second', marker: 20 } },
		];
		expect(observed).toEqual({
			ranBootEmitter: false,
			inspected: { name: '[-]', id: actionIds['[-]'] },
			paused: { state: 'Done', marker: 24, batches: 1, deliveries: 4 },
			batches,
			deliveries: batches.flatMap(batch => order === 'fifo' ? batch.entries : [...batch.entries].reverse()),
		});
	});

	it.skipIf(lang === ModuleNames.Python && !pythonCmd)('bounds automatic steps per action and keeps a failed replay atomic', async () => {
		const name = `bypass_limit_${lang.replaceAll('-', '_')}`;
		await generateAndSave({ input: loop, automataName: 'Loop', lang }, name);
		const file = path.join(fixtures, 'generated', `${name}_generated.${extension}`);
		const runs = lang === ModuleNames.Python
			? JSON.parse(execFileSync(pythonCmd!, ['-B', path.join(fixtures, 'bypassEvents.py'), file, 'loop'], {
				input: JSON.stringify(loopCommands),
				encoding: 'utf8',
				timeout: 10000,
			}))
			: await runLoop(file);
		const visits = Array.from({ length: 513 }, (_, i) => i + 1);
		// Prepare reduces before Run overflows. Retrying Prepare advances the epoch to 2 as Run starts, then Run commits at 3.
		const automatic = actionIds['[-]'];
		expect(runs).toEqual([
			{
				error: expect.stringContaining('Walk'),
				state: 'Idle',
				count: 0,
				action: null,
				cycle: 1,
				entryEpoch: 1,
				epoch: 1,
				batches: [],
			},
			{
				error: null,
				state: 'Done',
				count: 512,
				action: automatic,
				cycle: 2,
				entryEpoch: 2,
				epoch: 3,
				batches: [visits.slice(0, 512)],
			},
			{
				error: null,
				state: 'Walk',
				count: 513,
				action: automatic,
				cycle: 4,
				entryEpoch: 4,
				epoch: 5,
				batches: [visits],
			},
		]);
		expect(runs[0].error).toContain('512');
	});
});
