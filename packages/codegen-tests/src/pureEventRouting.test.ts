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

it.each([
	[() => ({}), /invalid.*onEmittedEvents/],
	[() => ({ onEmittedEvents: () => undefined }), /invalid.*unsubscribe/],
] as const)('rolls back earlier subscriptions when a factory violates the emission contract (%#)', async (invalid, error) => {
	const { createEventBus } = await loadMachine(sender, 'Sender', ModuleNames.PureJavaScript, false);
	const unsubscribe = vi.fn();
	const connected = () => ({ onEmittedEvents: () => unsubscribe });
	expect(() => createEventBus('routing', { connected, invalid })).toThrow(error);
	expect(unsubscribe).toHaveBeenCalledOnce();
});
