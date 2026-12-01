import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { expect, it, vi } from 'vitest';
import { generateAndSave, generateAndSaveFiles } from './fixtures/utils';

const sender = `stateDiagram-v2
[*] --> Idle
Idle --> Sent: Launch
Sent --> Synced: Sync
Synced --> Sent: Launch
note right of Idle
+Init
subscribe/Aa Launch ($member)
subscribe/routeShared Sync
end note
note right of Sent
#{member} <= $member
emit/forward ($member) <= #{member}
end note`;

const receiver = `stateDiagram-v2
[*] --> Idle
Idle --> Armed: Arm
Armed --> Received: Receive
Received --> Synced: Sync
note right of Idle
+Init
subscribe/BB Arm
subscribe/forward Receive ($member)
subscribe/routeShared Sync
end note
note right of Received
#{member} <= $member
end note`;

async function loadMachine(
	input: string,
	automataName: string,
	lang: typeof ModuleNames.PureJavaScript | typeof ModuleNames.PureTypeScript,
	split: boolean,
) {
	const options = { input, automataName, lang };
	const name = `pure_routing_${automataName}_${lang}`;
	if (split) return import(await generateAndSaveFiles(options, name));
	await generateAndSave(options, name);
	const directory = fileURLToPath(new URL('./fixtures/generated/', import.meta.url));
	return import(path.join(directory, `${name}_generated.js`));
}

it.each([
	[ModuleNames.PureJavaScript, ModuleNames.PureJavaScript, false],
	[ModuleNames.PureTypeScript, ModuleNames.PureTypeScript, false],
	[ModuleNames.PureJavaScript, ModuleNames.PureTypeScript, true],
	[ModuleNames.PureTypeScript, ModuleNames.PureJavaScript, true],
] as const)('routes independent %s and %s machines (split: %s)', async (firstLang, secondLang, split) => {
	const a = await loadMachine(sender, 'Sender', firstLang, split);
	const b = await loadMachine(receiver, 'Receiver', secondLang, split);
	// Aa and BB have the same initial numeric hash in separately generated diagrams.
	expect(a.eventDictionary.Aa).not.toBe(b.eventDictionary.BB);
	expect(a.eventDictionary.forward).toBe(b.eventDictionary.forward);
	expect(a.eventDictionary.routeShared).toBe(b.eventDictionary.routeShared);

	const [bus, machines, cleanup] = a.createEventBus('routing', { a: a.createSender, b: b.createReceiver });
	const toA = vi.spyOn(machines.a, 'dispatch');
	const toB = vi.spyOn(machines.b, 'dispatch');
	const arm = { event: b.eventDictionary.BB, meta: {} };
	const member = { member: 'A' };
	const launch = { event: a.eventDictionary.Aa, meta: member };
	const forward = { event: b.eventDictionary.forward, meta: member };
	const sync = { event: a.eventDictionary.routeShared, meta: {} };
	try {
		bus.dispatch(arm);
		expect(machines.a.state).toBe(a.statesDictionary.Idle);
		expect(machines.b.state).toBe(b.statesDictionary.Armed);
		bus.dispatch(launch);
		expect(machines.b.getContext()).toEqual({ state: b.statesDictionary.Received, context: member });
		bus.dispatch(sync);
		expect(bus.getEventStack()).toEqual([arm, launch, forward, sync]);
		expect(toA.mock.calls).toEqual([
			[{ action: a.actionsDictionary.Launch, payload: member }],
			[{ action: a.actionsDictionary.Sync, payload: {} }],
		]);
		expect(toB.mock.calls).toEqual([
			[{ action: b.actionsDictionary.Arm, payload: {} }],
			[{ action: b.actionsDictionary.Receive, payload: member }],
			[{ action: b.actionsDictionary.Sync, payload: {} }],
		]);

		cleanup();
		cleanup();
		bus.dispatch(sync);
		expect(toA).toHaveBeenCalledTimes(2);
		expect(toB).toHaveBeenCalledTimes(3);
		machines.a.dispatch({ action: a.actionsDictionary.Launch, payload: member });
		expect(machines.a.state).toBe(a.statesDictionary.Sent);
		expect(bus.getEventStack()).toEqual([arm, launch, forward, sync, sync]);
	} finally {
		cleanup();
	}
});

it.each([ModuleNames.PureJavaScript, ModuleNames.PureTypeScript] as const)('returns detached dispatch snapshots in %s', async (lang) => {
	const a = await loadMachine(sender, 'Sender', lang, false);
	const machine = a.createSender();
	const launch = { action: a.actionsDictionary.Launch, payload: { member: 'A' } };
	const sync = { action: a.actionsDictionary.Sync, payload: {} };
	const assertDetached = (result: { state: number; context: Record<string, unknown> }) => {
		const installed = machine.getContext();
		expect(result).toEqual(installed);
		result.context.member = 'modified by caller';
		expect(machine.getContext()).toEqual(installed);
	};
	assertDetached(machine.dispatch({ action: -999, payload: {} }));
	assertDetached(machine.dispatch(sync)); // Declared, but unavailable from Idle.
	machine.pause();
	assertDetached(machine.dispatch(launch));
	machine.resume();
	machine.disable();
	assertDetached(machine.dispatch(sync));
	machine.enable();
	assertDetached(machine.dispatch(sync));

	machine.onEmittedEvents(() => machine.dispatch(sync));
	const outer = machine.dispatch(launch);
	expect(outer).toEqual({ state: a.statesDictionary.Sent, context: launch.payload });
	expect(machine.state).toBe(a.statesDictionary.Synced);
});

it.each([ModuleNames.PureJavaScript, ModuleNames.PureTypeScript] as const)('disconnects only the destroyed %s machine and accepts eventless factories', async (lang) => {
	const a = await loadMachine(sender, 'Sender', lang, true);
	const [bus, machines, cleanup] = a.createEventBus('routing', {
		retired: a.createSender,
		live: a.createSender,
		eventless: () => ({ label: 'eventless' }),
		nullAdapter: () => ({ eventAdapter: null }),
	});
	const member = { member: 'A' };
	const action = { action: a.actionsDictionary.Launch, payload: member };
	const launch = { event: a.eventDictionary.Aa, meta: member };
	const forward = { event: a.eventDictionary.forward, meta: member };
	const listener = vi.fn();
	const { retired, live } = machines;
	const unsubscribe = retired.onEmittedEvents(listener);
	try {
		retired.pause().dispatch(action);
		retired.destroy();
		retired.destroy();
		retired.resume();
		expect(retired.state).toBe(a.statesDictionary.Idle);

		bus.dispatch(launch);
		expect(retired.state).toBe(a.statesDictionary.Idle);
		expect(live.state).toBe(a.statesDictionary.Sent);
		expect(machines.eventless.label).toBe('eventless');
		expect(bus.getEventStack()).toEqual([launch, forward]);

		// Even a newly registered emitter must not reach the disposed subscriptions.
		retired.eventAdapter.addEventEmitter(a.statesDictionary.Sent, () => forward);
		retired.dispatch(action);
		expect(retired.state).toBe(a.statesDictionary.Sent);
		expect(listener).not.toHaveBeenCalled();
		expect(bus.getEventStack()).toEqual([launch, forward]);
	} finally {
		unsubscribe();
		cleanup();
		cleanup();
	}
});

it.each([ModuleNames.PureJavaScript, ModuleNames.PureTypeScript] as const)('forwards emissions from a handwritten %s factory without an adapter until cleanup', async (lang) => {
	const a = await loadMachine(sender, 'Sender', lang, false);
	const launch = { event: a.eventDictionary.Aa, meta: { member: 'A' } };
	const subscribers = new Set<(events: Array<typeof launch>) => void>();
	const publisher = () => ({
		onEmittedEvents(listener: (events: Array<typeof launch>) => void) {
			subscribers.add(listener);
			return () => subscribers.delete(listener);
		},
	});
	const [bus, machines, cleanup] = a.createEventBus('routing', { publisher, receiver: a.createSender });
	const publish = () => subscribers.forEach(listener => listener([launch]));
	try {
		publish();
		expect(machines.receiver.state).toBe(a.statesDictionary.Sent);
		const expected = [launch, { event: a.eventDictionary.forward, meta: launch.meta }];
		expect(bus.getEventStack()).toEqual(expected);
		cleanup();
		publish();
		expect(bus.getEventStack()).toEqual(expected);
	} finally {
		cleanup();
	}
});

const eventAdapter = { handleEvent: () => [] };
it.each([
	[() => ({ eventAdapter }), /invalid.*onEmittedEvents/],
	[() => ({ eventAdapter, onEmittedEvents: () => undefined }), /invalid.*unsubscribe/],
	[() => ({ onEmittedEvents: () => undefined }), /invalid.*unsubscribe/],
] as const)('rolls back earlier subscriptions when a factory violates the emission contract (%#)', async (invalid, error) => {
	const { createEventBus } = await loadMachine(sender, 'Sender', ModuleNames.PureJavaScript, false);
	const unsubscribe = vi.fn();
	const connected = () => ({ eventAdapter, onEmittedEvents: () => unsubscribe });
	expect(() => createEventBus('routing', { connected, invalid })).toThrow(error);
	expect(unsubscribe).toHaveBeenCalledOnce();
});
