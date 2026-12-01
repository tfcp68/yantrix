import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { generateAutomataFiles, ModuleNames } from '@yantrix/codegen';
import { createStateDiagram, parseStateDiagram } from '@yantrix/mermaid-parser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pythonCmd } from './fixtures/python';
import { generateAutomata } from './fixtures/utils';

function diagram(action: string) {
	return `stateDiagram-v2
		[*] --> Idle: Init
		Idle --> Done: ${action}
		note right of Idle
			+Init
		end note
		note right of Done
			emit/updated
		end note`;
}

async function generateFiles(className: string, action: string) {
	const machine = await createStateDiagram(await parseStateDiagram(diagram(action)));
	return generateAutomataFiles(machine, { outLang: ModuleNames.Python, className });
}

it('prevents a machine file from overwriting the shared Python runtime', async () => {
	await expect(generateFiles('_Yantrix_Effects', 'Run')).rejects.toThrow(/_yantrix_effects\.py/);
});

describe.skipIf(!pythonCmd)('python runtime packaging', () => {
	let directory: string;
	let packageDir: string;

	beforeAll(async () => {
		directory = fs.mkdtempSync(path.join(tmpdir(), 'yantrix-python-imports-'));
		packageDir = path.join(directory, 'machines');
		fs.mkdirSync(packageDir);
		fs.writeFileSync(path.join(packageDir, '__init__.py'), '');
		const checkout = await generateFiles('Checkout', 'Pay');
		const inventory = await generateFiles('Inventory', 'Reserve');
		const runtime = '_yantrix_effects.py';
		expect(checkout[runtime]).toEqual(expect.any(String));
		expect(inventory[runtime]).toBe(checkout[runtime]);
		for (const [filename, source] of Object.entries({ ...checkout, ...inventory })) {
			fs.writeFileSync(path.join(packageDir, filename), source);
		}
	});

	afterAll(() => {
		if (directory) fs.rmSync(directory, { recursive: true, force: true });
	});

	it.each(['top-level', 'package'])('shares runtime types across two %s imports', (mode) => {
		const program = `
import importlib, sys
sys.path.insert(0, sys.argv[1])
prefix = sys.argv[2]
checkout = importlib.import_module(prefix + 'Checkout')
inventory = importlib.import_module(prefix + 'Inventory')
runtime = importlib.import_module(prefix + '_yantrix_effects')
for name in ('ModelStore', 'EffectScheduler', 'ModelSubscriberError', 'when_model'):
    assert getattr(checkout, name) is getattr(inventory, name) is getattr(runtime, name), name

cart = checkout.create_checkout()
events = []
cart['on_emitted_events'](events.extend)
cart['dispatch'](checkout.create_action('Pay', {}))
assert [event['event'] for event in events] == [checkout.event_dictionary['updated']]

store = checkout.ModelStore({'count': 0})
increase = inventory.when_model(lambda event, model: True, lambda event, model: {'count': model['count'] + 1})
scheduler = inventory.EffectScheduler(store, [{checkout.event_dictionary['updated']: [increase]}])
failure = LookupError('observer failed')
def fail(next_model, previous_model):
    raise failure
store.subscribe(fail)
try:
    scheduler.enqueue(events[0]).flush()
except inventory.ModelSubscriberError as aggregate:
    assert aggregate.errors == (failure,)
else:
    raise AssertionError('missing subscriber error')
assert store.get() == {'count': 1}
`;
		const args = mode === 'package' ? [directory, 'machines.'] : [packageDir, ''];
		execFileSync(pythonCmd!, ['-I', '-S', '-B', '-c', program, ...args], { timeout: 10000 });
	});

	it('executes single-file output without a companion runtime', async () => {
		const isolated = path.join(directory, 'standalone');
		fs.mkdirSync(isolated);
		const source = await generateAutomata({ input: diagram('Move'), automataName: 'Solo', lang: ModuleNames.Python });
		fs.writeFileSync(path.join(isolated, 'Solo.py'), source);
		const program = `
import sys
sys.path.insert(0, sys.argv[1])
import Solo
machine = Solo.create_solo()
events = []
machine['on_emitted_events'](events.extend)
machine['dispatch'](Solo.create_action('Move', {}))
store = Solo.ModelStore([])
scheduler = Solo.EffectScheduler(store, [{Solo.event_dictionary['updated']: [lambda event, model: [*model, 'moved']]}])
assert scheduler.enqueue(events[0]).flush()['model'] == ['moved']
`;
		execFileSync(pythonCmd!, ['-I', '-S', '-B', '-c', program, isolated], { timeout: 10000 });
	});
});
