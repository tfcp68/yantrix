import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { describe, expect, it, vi } from 'vitest';
import { pythonCmd } from './fixtures/python';
import { generateAndSave } from './fixtures/utils';

const diagram = `stateDiagram-v2
[*] --> Idle: Init
Idle --> First: Go
Done --> First: Go
First --> Second: [-]
state finish <<choice>>
Second --> finish: [-]
finish --> Done: isLess(#marker,20)
finish --> Idle: isGreater(#marker,20)
note right of Idle
+Init
#{marker} <= add(0,0)
emit/boot ($born=inc(0))
end note
note right of First
+ByPass
#{marker} <= $marker
emit/enteredFirst ($marker, $stateName=_currentStateName(), $stateId=_currentStateId()) <= #{marker}
emit/anotherFirst ($marker, $stateName=_currentStateName(), $stateId=_currentStateId()) <= #{marker}
end note
note right of Second
+ByPass
#{marker} <= add(#marker,10)
emit/enteredSecond ($marker, $stateName=_currentStateName(), $stateId=_currentStateId()) <= #{marker}
end note
note right of Done
#{marker} <= add(#marker,10)
emit/finished ($marker, $stateName=_currentStateName(), $stateId=_currentStateId()) <= #{marker}
end note`;

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));

type TEventValue = { event: number; meta: { marker: number; stateName: string; stateId: number } };
type TEntry = [event: string, marker: number, stateName: string, stateFromId: string];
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
	];
	const batches: TBatch[] = [];
	const deliveries: TEntry[] = [];
	const unsubscribe = machine.onEmittedEvents((events: TEventValue[]) => {
		batches.push({ entries: events.map(entry), visible: snapshot() });
	});
	const go = (marker: number) => machine.dispatch({ action: mod.actionsDictionary.Go, payload: { marker } });
	try {
		for (const id of eventNames.keys()) bus.subscribe(id, (event: TEventValue) => deliveries.push(entry(event)));
		go(4);
		await bus.whenIdle?.();
		machine.pause();
		go(6);
		go(8);
		await bus.whenIdle?.();
		const paused = { ...snapshot(), batches: batches.length, deliveries: deliveries.length };
		machine.resume();
		await bus.whenIdle?.();
		go(10); // Neither branch matches the marker of 20 in Second.
		await bus.whenIdle?.();
		return { ranBootEmitter, paused, batches, deliveries };
	} finally {
		unsubscribe();
		cleanup();
	}
}

function entries(marker: number): TEntry[] {
	return [
		['enteredFirst', marker, 'First', 'First'],
		['anotherFirst', marker, 'First', 'First'],
		['enteredSecond', marker + 10, 'Second', 'Second'],
		['finished', marker + 20, 'Done', 'Done'],
	];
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
			{ entries: entries(4), visible: { state: 'Done', marker: 24 } },
			{ entries: [...entries(6), ...entries(8)], visible: { state: 'Done', marker: 28 } },
			{ entries: entries(10).slice(0, 3), visible: { state: 'Second', marker: 20 } },
		];
		expect(observed).toEqual({
			ranBootEmitter: false,
			paused: { state: 'Done', marker: 24, batches: 1, deliveries: 4 },
			batches,
			deliveries: batches.flatMap(batch => order === 'fifo' ? batch.entries : [...batch.entries].reverse()),
		});
	});
});
