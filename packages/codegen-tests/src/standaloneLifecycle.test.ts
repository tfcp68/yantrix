import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { describe, expect, it, vi } from 'vitest';
import { pythonCmd } from './fixtures/python';
import { generateAutomata } from './fixtures/utils';

const diagram = `stateDiagram-v2
[*] --> Idle
Idle --> Ready: Open (value)
Ready --> Ready: Record (value)
state choose <<choice>>
Ready --> choose: Choose (value)
choose --> Ready: isEqual($value, 1)
choose --> Idle: isGreater($value, 1)
note right of Idle
+Init
#{marker} <= add(40,2)
emit/boot ($born=inc(0))
subscribe/open Open ($value)
subscribe/record Record ($value)
end note
note right of Ready
#{marker} <= $value
emit/marked ($marker) <= #{marker}
end note`;

type TCommand = ['direct' | 'event', string, number] | ['initial' | 'pause' | 'resume' | 'enable' | 'disable' | 'discard' | 'cleanup'];

interface ICheckpoint {
	command: TCommand;
	marker: number;
	cycle: number;
	emits?: number[];
	detached?: boolean;
}

// Cycles count enabled, unpaused dispatch calls. Replaying a queue on resume does not add a cycle.
const checkpoints: ICheckpoint[] = [
	{ command: ['initial'], marker: 42, cycle: 1 },
	{ command: ['event', 'open', 7], marker: 7, cycle: 2, emits: [7] },
	{ command: ['event', 'open', 8], marker: 7, cycle: 3 }, // Open is unavailable in Ready.
	{ command: ['direct', 'Choose', 0], marker: 7, cycle: 4 }, // No matching fork.
	{ command: ['direct', 'Record', 7], marker: 7, cycle: 5, emits: [7] }, // Same state and context values.
	{ command: ['pause'], marker: 7, cycle: 5 },
	{ command: ['event', 'record', 10], marker: 7, cycle: 5 },
	{ command: ['direct', 'Open', 5], marker: 7, cycle: 5 }, // Ignored between two valid queued actions.
	{ command: ['disable'], marker: 7, cycle: 5 },
	{ command: ['direct', 'Record', 20], marker: 7, cycle: 5 }, // Paused work remains queued even while disabled.
	{ command: ['resume'], marker: 7, cycle: 5 },
	{ command: ['event', 'record', 999], marker: 7, cycle: 5 }, // Disabled and unpaused: discard this action.
	{ command: ['direct', 'Record', 888], marker: 7, cycle: 5 },
	{ command: ['enable'], marker: 7, cycle: 5 },
	{ command: ['resume'], marker: 20, cycle: 5, emits: [10, 20] },
	{ command: ['pause'], marker: 20, cycle: 5 },
	{ command: ['direct', 'Record', 30], marker: 20, cycle: 5 },
	{ command: ['disable'], marker: 20, cycle: 5 },
	{ command: ['resume'], marker: 20, cycle: 5 },
	{ command: ['enable'], marker: 20, cycle: 5 },
	{ command: ['direct', 'Record', 40], marker: 40, cycle: 6, emits: [30, 40] },
	{ command: ['pause'], marker: 40, cycle: 6 },
	{ command: ['event', 'record', 50], marker: 40, cycle: 6 },
	{ command: ['discard'], marker: 40, cycle: 6 }, // disable(true) discards the queued action.
	{ command: ['enable'], marker: 40, cycle: 6 },
	{ command: ['resume'], marker: 40, cycle: 6 },
	{ command: ['cleanup'], marker: 40, cycle: 6 },
	{ command: ['direct', 'Record', 60], marker: 60, cycle: 7, emits: [60], detached: true },
];

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const targets = [
	[ModuleNames.TypeScript, 'ts'],
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.PureJavaScript, 'js'],
	[ModuleNames.PureTypeScript, 'js'],
	[ModuleNames.Python, 'py'],
] as const;

async function runJavaScript(file: string) {
	const mod = await import(file);
	// Only the initial state's emitter calls inc. Install the spy before constructing the machine.
	const functions = vi.spyOn(mod.functionDictionary, 'get');
	const [bus, machines, cleanup] = mod.createEventBus('lifecycle', { session: mod.Session ?? mod.createSession });
	const bootEmitted = functions.mock.calls.some(([name]) => name === 'inc');
	functions.mockRestore();
	const machine = machines.session;
	const states = new Map(Object.entries(mod.statesDictionary).map(([name, id]) => [id, name]));
	const adapter: { handleTransition: (snapshot: { context: { marker: number } }) => unknown } = machine.eventAdapter;
	const emit = vi.spyOn(adapter, 'handleTransition');
	const deliveries: unknown[] = [];
	bus.subscribe(mod.eventDictionary.marked, ({ meta }: { meta: unknown }) => {
		deliveries.push({ meta, visible: machine.getContext().context.marker });
	});
	const rows = [];
	try {
		expect(bootEmitted, 'constructing the machine evaluated an emitter').toBe(false);
		for (const { command: [operation, name, value] } of checkpoints) {
			let result;
			if (operation === 'direct') {
				const snapshot = machine.dispatch({ action: mod.actionsDictionary[name], payload: { value } });
				result = { ...snapshot, state: states.get(snapshot.state), context: { ...snapshot.context } };
			} else if (operation === 'event') {
				bus.dispatch({ event: mod.eventDictionary[name], meta: { value } });
			} else if (operation === 'discard') {
				machine.disable(true);
			} else if (operation === 'cleanup') {
				cleanup();
			} else if (operation !== 'initial') {
				machine[operation]();
			}
			await bus.whenIdle?.();
			const { state, context } = machine.getContext();
			const emits = emit.mock.calls.map(([snapshot]) => snapshot.context.marker);
			rows.push({
				state: states.get(state),
				context,
				cycle: machine.currentCycle,
				emits,
				deliveries: deliveries.splice(0),
				...(result && { result }),
			});
			emit.mockClear();
		}
	} finally {
		cleanup();
	}
	return rows;
}

describe.each(targets)('%s lifecycle', (lang, extension) => {
	it.skipIf(lang === ModuleNames.Python && !pythonCmd).each(['fifo', 'lifo'] as const)('commits entries in %s order', async (order) => {
		const directory = path.join(fixtures, 'generated');
		fs.mkdirSync(directory, { recursive: true });
		const file = path.join(directory, `lifecycle_${lang.replaceAll('-', '_')}_${order}_generated.${extension}`);
		const source = await generateAutomata({ input: diagram, automataName: 'Session', lang, eventBusOrder: order });
		fs.writeFileSync(file, source);
		const rows = lang === ModuleNames.Python
			? JSON.parse(execFileSync(pythonCmd!, ['-B', path.join(fixtures, 'standaloneLifecycle.py'), file], {
				input: JSON.stringify(checkpoints.map(step => step.command)),
				encoding: 'utf8',
				timeout: 10000,
			}))
			: await runJavaScript(file);
		expect(rows).toHaveLength(checkpoints.length);
		for (const [index, { command, marker, cycle, emits = [], detached }] of checkpoints.entries()) {
			const delivered = order === 'fifo' ? emits : [...emits].reverse();
			const snapshot = { state: command[0] === 'initial' ? 'Idle' : 'Ready', context: { marker } };
			expect(rows[index], `step ${index}: ${command.join(' ')}`).toStrictEqual({
				...snapshot,
				cycle,
				emits,
				deliveries: (detached ? [] : delivered).map(value => ({ meta: { marker: value }, visible: marker })),
				...(command[0] === 'direct' && { result: snapshot }),
			});
		}
	});
});
