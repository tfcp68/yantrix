import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { AutomataEventAdapter, CoreLoop, EffectScheduler, EventDictionary, ModelStore } from '@yantrix/core';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { generateAndSave, saveFile } from './fixtures/utils';

const generated = fileURLToPath(new URL('./fixtures/generated', import.meta.url));

async function generateRoutingSlice(
	event: string,
	lang: typeof ModuleNames.JavaScript | typeof ModuleNames.TypeScript,
	ext: 'js' | 'ts',
) {
	const className = `Flow${event}`;
	const fixture = `routing_${event}_${ext}`;
	const input = `stateDiagram-v2
		[*] --> Idle: Init
		Idle --> Applied: APPLY
		note right of Idle
			+Init
			subscribe/start${event} APPLY
		end note
		note right of Applied
			#{stateId, actionId, cycle} <= _currentStateId(), _currentActionId(), _currentCycle()
			effect/${event}
			effect/routeShared
		end note`;
	await generateAndSave({ input, automataName: className, lang }, fixture);
	return import(path.join(generated, `${fixture}_generated.${ext}`));
}

it.each([
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.TypeScript, 'ts'],
] as const)('routes colliding and shared Event names across separately generated slices in %s', async (lang, ext) => {
	// Aa and BB have the same initial hash. The shared name must still reach both slices.
	const first = await generateRoutingSlice('Aa', lang, ext);
	const second = await generateRoutingSlice('BB', lang, ext);
	expect(first.eventDictionary.Aa).not.toBe(second.eventDictionary.BB);
	expect([first.eventDictionary.Aa, second.eventDictionary.BB])
		.toEqual(EventDictionary.getEventValues({ keys: ['Aa', 'BB'] }));
	expect(first.eventDictionary.routeShared).toBe(second.eventDictionary.routeShared);

	const initial = { left: 0, right: 0, sharedLeft: 0, sharedRight: 0 };
	const store = new ModelStore(initial);
	const loop = new CoreLoop({ effectScheduler: new EffectScheduler({ store }) });
	const increment = (field: keyof typeof initial) => (_event: unknown, model: typeof initial) =>
		({ ...model, [field]: model[field] + 1 });
	loop.registerSlice(first.createFlowAaSlice({ Aa: increment('left'), routeShared: increment('sharedLeft') }));
	loop.registerSlice(second.createFlowBBSlice({ BB: increment('right'), routeShared: increment('sharedRight') }));
	try {
		loop.getBus().dispatch({ event: first.eventDictionary.startAa, meta: null });
		await loop.whenIdle();
		expect(store.get()).toEqual({ left: 1, right: 0, sharedLeft: 1, sharedRight: 1 });
		loop.getBus().dispatch({ event: second.eventDictionary.startBB, meta: null });
		await loop.whenIdle();
		expect(store.get()).toEqual({ left: 1, right: 1, sharedLeft: 2, sharedRight: 2 });
	} finally {
		loop.stop();
	}
});

it('type-checks independently generated slices on a loop restricted to their combined event IDs', async () => {
	await generateRoutingSlice('Aa', ModuleNames.TypeScript, 'ts');
	await generateRoutingSlice('BB', ModuleNames.TypeScript, 'ts');
	await generateAndSave({
		input: `stateDiagram-v2
			[*] --> Idle: Init
			Idle --> Active: Apply
			note right of Idle
				+Init
			end note`,
		automataName: 'NoEvents',
		lang: ModuleNames.TypeScript,
	}, 'routing_none_ts');
	saveFile('routing_consumer', `
		import { AutomataEventAdapter, CoreLoop, EffectScheduler, EventDictionary, ModelStore } from '@yantrix/core';
		import {
			createEventBus, createFlowAaEventAdapter, createFlowAaSlice, eventDictionary as aa, FlowAa, type TFlowAaEventMeta,
		} from './routing_Aa_ts_generated.js';
		import {
			createFlowBBSlice, eventDictionary as bb, FlowBB, type TFlowBBEventMeta,
		} from './routing_BB_ts_generated.js';
		import { NoEvents } from './routing_none_ts_generated.js';

		type Model = { count: number };
		type AaEvent = (typeof aa)[keyof typeof aa];
		type Ev = AaEvent | (typeof bb)[keyof typeof bb];
		type Meta = TFlowAaEventMeta & TFlowBBEventMeta & Record<typeof aa.startAa | typeof bb.startBB, null>;

		const store = new ModelStore<Model>({ count: 0 });
		const loop = new CoreLoop<Ev, Meta, Model>({
			effectScheduler: new EffectScheduler<Model, Ev, Meta>({ store }),
		});
		const keep = (_event: unknown, model: Readonly<Model>) => model;
		const first = createFlowAaSlice<Model>({ Aa: keep, routeShared: keep });
		const second = createFlowBBSlice<Model>({ BB: keep, routeShared: keep });
		loop.registerSlice(first).registerSlice(second);
		loop.getBus().dispatch({ event: aa.startAa, meta: null });
		loop.getBus().dispatch({ event: bb.startBB, meta: null });

		const openLoop = new CoreLoop({ effectScheduler: new EffectScheduler({ store }) });
		openLoop.registerSlice(first).registerSlice(second);

		const firstOnly = new CoreLoop<AaEvent, Meta, Model>({
			effectScheduler: new EffectScheduler<Model, AaEvent, Meta>({ store }),
		});
		firstOnly.registerSlice(first);
		// @ts-expect-error This slice also produces BB, which firstOnly cannot route.
		firstOnly.registerSlice(second);

		type CommandMeta = Record<typeof aa.startAa, { source: string }>;
		const sourceLoop = new CoreLoop<AaEvent, TFlowAaEventMeta & CommandMeta, Model>({
			effectScheduler: new EffectScheduler<Model, AaEvent, TFlowAaEventMeta & CommandMeta>({ store }),
		});
		sourceLoop.registerSlice(createFlowAaSlice<Model, CommandMeta>({ Aa: keep, routeShared: keep }));
		sourceLoop.getBus().dispatch({ event: aa.startAa, meta: { source: 'panel' } });
		// @ts-expect-error The application requires the command source to be a string.
		sourceLoop.getBus().dispatch({ event: aa.startAa, meta: { source: 7 } });

		type IncompatibleMeta = TFlowBBEventMeta & Record<typeof aa.Aa, { required: number }>
			& Record<typeof aa.startAa | typeof bb.startBB, null>;
		const incompatible = new CoreLoop<Ev, IncompatibleMeta, Model>({
			effectScheduler: new EffectScheduler<Model, Ev, IncompatibleMeta>({ store }),
		});
		// @ts-expect-error Aa emits empty metadata, so it cannot supply the required field.
		incompatible.registerSlice(first);

		const unrelated = EventDictionary.resolveEvent('notInEitherDiagram');
		// @ts-expect-error Both diagrams omit this event.
		loop.getBus().dispatch({ event: unrelated, meta: null });
		// @ts-expect-error These events all have empty metadata or null.
		loop.getBus().dispatch({ event: aa.Aa, meta: { unexpected: true } });
		// @ts-expect-error Only the other diagram declares startBB.
		first.dispatchEvent({ event: bb.startBB, meta: null });

		const [, machines, cleanup] = createEventBus('routing', { first: FlowAa, second: FlowBB });
		const observedAa: AaEvent[] = machines.first.eventAdapter!.getObservedEvents();
		const observedBB: Array<(typeof bb)[keyof typeof bb]> = machines.second.eventAdapter!.getObservedEvents();
		FlowAa.hasState(new FlowAa<CommandMeta>(), 'Idle');
		cleanup();

		declare function acceptAaEvent(id: AaEvent | null): void;
		declare const candidate: unknown;
		const adapter = createFlowAaEventAdapter();
		if (adapter.validateEvent(candidate)) acceptAaEvent(candidate);
		const machine = first.getMachines().FlowAa!;
		const snapshot = machine.getContext();
		for (const packet of adapter.handleTransition(snapshot)) acceptAaEvent(packet.event);
		for (const packet of machine.eventAdapter!.handleTransition(snapshot)) acceptAaEvent(packet.event);

		type ExternalMeta = { 1: { amount: number } };
		const external = new AutomataEventAdapter<1, ExternalMeta>();
		const noEvents = new NoEvents();
		const noIds: never[] = noEvents.eventAdapter!.getObservedEvents();
		const extended = new NoEvents(external);
		const externalIds: 1[] = extended.eventAdapter!.getObservedEvents();
		extended.setEventAdapter(external);
		// @ts-expect-error A replacement adapter must handle the machine's external event.
		extended.setEventAdapter(new AutomataEventAdapter<2>());
		extended.eventAdapter!.handleEvent({ event: 1, meta: { amount: 2 } });
		// @ts-expect-error This adapter only handles event 1.
		extended.eventAdapter!.handleEvent({ event: 2, meta: null });
		// @ts-expect-error The adapter requires a numeric amount.
		extended.eventAdapter!.handleEvent({ event: 1, meta: { amount: 'two' } });
		const deferred = new NoEvents<1, ExternalMeta>();
		deferred.setEventAdapter(external);
		deferred.eventAdapter!.handleEvent({ event: 1, meta: { amount: 2 } });
	`, 'ts');
	const consumer = path.join(generated, 'routing_consumer_generated.ts');
	const program = ts.createProgram([consumer], {
		module: ts.ModuleKind.NodeNext,
		target: ts.ScriptTarget.ES2022,
		types: ['node'],
		strict: true,
		noUncheckedIndexedAccess: true,
		noEmit: true,
	});
	expect(ts.getPreEmitDiagnostics(program).map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')))
		.toEqual([]);
	const { NoEvents, actionsDictionary, statesDictionary } = await import(path.join(generated, 'routing_none_ts_generated.ts'));
	const external = new AutomataEventAdapter<1, { 1: { amount: number } }>();
	external.setEventValidator((id: unknown): id is 1 => id === 1);
	external.addEventListener(1, () => ({ action: actionsDictionary.Apply, payload: {} }));
	const machine = new NoEvents(external);
	const deferred = new NoEvents();
	expect(deferred.eventAdapter.getObservedEvents()).toEqual([]);
	expect(deferred.validateEvent(1)).toBe(false);
	deferred.setEventAdapter(external);
	expect(deferred.validateEvent(1)).toBe(true);
	expect(machine.validateEvent(1)).toBe(true);
	expect(machine.validateEvent(2)).toBe(false);
	for (const action of machine.eventAdapter.handleEvent({ event: 1, meta: { amount: 2 } })) machine.dispatch(action);
	expect(machine.state).toBe(statesDictionary.Active);
	const replacement = new AutomataEventAdapter<1, { 1: { amount: number } }>();
	replacement.setEventValidator((_id: unknown): _id is 1 => false);
	machine.setEventAdapter(replacement);
	expect(machine.validateEvent(1)).toBe(false);
	machine.setEventAdapter(external);
	expect(machine.validateEvent(1)).toBe(true);
	machine.setEventAdapter(null);
	expect(machine.validateEvent(1)).toBe(false);
}, 30000);
