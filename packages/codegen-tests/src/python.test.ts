import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateStorageBindings, ModuleNames } from '@yantrix/codegen';
import { describe, expect, it } from 'vitest';
import templates from './fixtures/eventsTemplates.js';
import { pythonCmd } from './fixtures/python.js';
import { generateAndSave, generateAutomata } from './fixtures/utils.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const generatedDir = path.resolve(dirname, 'fixtures/generated');

const trafficInput = `stateDiagram-v2
	[*] --> Off: Reset (initialCounter=0)
	Off --> Red: Switch
	Red --> RedYellow: Switch
	RedYellow --> Green: Switch
	Green --> Yellow: Switch
	Yellow --> Red: Switch
note right of [*]
#{ counter = 0 } <= coalesce($initialCounter, inc(#counter = 0))
end note
note left of Off
+Init
end note
`;

const describeExec = pythonCmd ? describe : describe.skip;

function pythonStorageBinding(module: string) {
	return {
		name: 'user-preferences',
		connector: { module, exportName: 'connect' },
		mapper: { module: '.preferences', exportName: 'preferences_mapper' },
	};
}

describeExec('python storage bindings', () => {
	it.each(['memory', 'sqlite'])('round-trips the projection through the selected %s connector', (backend) => {
		const output = generateStorageBindings({
			outLang: ModuleNames.Python,
			bindings: [pythonStorageBinding(`.${backend}_connector`)],
		});
		const other = backend === 'memory' ? 'sqlite' : 'memory';
		expect(output).not.toContain(`${other}_connector`);

		const directory = fs.mkdtempSync(path.join(tmpdir(), 'yantrix-storage-'));
		try {
			const pkg = path.join(directory, 'storage_example');
			fs.mkdirSync(pkg);
			// Only the selected connector is installed in the consuming Python package.
			for (const file of ['preferences.py', 'round_trip.py', `${backend}_connector.py`]) {
				fs.copyFileSync(path.join(dirname, 'fixtures/storage/python', file), path.join(pkg, file));
			}
			fs.writeFileSync(path.join(pkg, 'bindings.py'), output);
			execFileSync(pythonCmd!, ['-B', '-m', 'storage_example.round_trip', backend], { cwd: directory, timeout: 10000 });
		} finally {
			fs.rmSync(directory, { recursive: true, force: true });
		}
	});

	it('can create an empty binding list without imports or arguments', () => {
		const output = generateStorageBindings({ outLang: ModuleNames.Python, bindings: [] });
		expect(output).not.toMatch(/\bimport\b/);
		execFileSync(pythonCmd!, ['-c', `${output}\nassert create_storage_bindings() == []`], { timeout: 10000 });
	});
});

describe('python storage module references', () => {
	it.each(['.drivers..sqlite', './memory.py', 'pkg.class', 'pkg\nimport sys'])('rejects invalid module %j', (module) => {
		expect(() => generateStorageBindings({
			outLang: ModuleNames.Python,
			bindings: [pythonStorageBinding(module)],
		})).toThrow(/connector/i);
	});

	it('rejects Python keywords as imported exports', () => {
		const binding = pythonStorageBinding('drivers.memory');
		binding.mapper.exportName = 'class';
		expect(() => generateStorageBindings({ outLang: ModuleNames.Python, bindings: [binding] })).toThrow(/mapper/i);
	});
});

describe('python codegen - structural validation', async () => {
	const code = await generateAutomata({
		input: trafficInput,
		automataName: 'TrafficLight',
		lang: ModuleNames.Python,
	});

	it('generates states_dictionary', () => {
		expect(code).toContain('states_dictionary = {');
	});

	it('generates actions_dictionary', () => {
		expect(code).toContain('actions_dictionary = {');
	});

	it('generates action_to_state_from_state_dict', () => {
		expect(code).toContain('action_to_state_from_state_dict = {');
	});

	it('generates Off state hash', () => {
		expect(code).toContain('79183');
	});

	it('generates Red state hash', () => {
		expect(code).toContain('82033');
	});

	it('generates reducer functions', () => {
		expect(code).toMatch(/def _reducer_\d+/);
	});

	it('generates _get_default_context', () => {
		expect(code).toContain('def _get_default_context(prev_context, payload, function_dictionary)');
	});

	it('generates factory function', () => {
		expect(code).toContain('def create_traffic_light():');
	});

	it('factory returns dict with state key', () => {
		expect(code).toContain('\'state\': lambda: _state[0]');
	});

	it('generates helper functions', () => {
		expect(code).toContain('def get_state(name):');
		expect(code).toContain('def get_action(name):');
		expect(code).toContain('def create_action(name, payload):');
		expect(code).toContain('def has_state(instance, state_name):');
		expect(code).toContain('def get_epoch():');
	});

	it('generates function_dictionary', () => {
		expect(code).toContain('function_dictionary = {');
	});

	it('context uses coalesce in default context', () => {
		expect(code).toContain('function_dictionary[\'coalesce\']');
	});

	it('context uses inc builtin', () => {
		expect(code).toContain('function_dictionary[\'inc\']');
	});
});

describe('python codegen - no pydash, selective functions', async () => {
	const fnInput = `stateDiagram-v2
	[*] --> Active: Start
	Active --> Active: Update
note left of Active
	+Init
	#{ doubled = 0 } <= mult($val=0, 2)
end note
`;
	const code = await generateAutomata({
		input: fnInput,
		automataName: 'SelectiveFns',
		lang: ModuleNames.Python,
	});

	it('no pydash import in output', () => {
		expect(code).not.toContain('pydash');
	});

	it('mult is present in function_dictionary', () => {
		expect(code).toContain('\'mult\': mult');
	});

	it('unused functions not emitted (sort not used)', () => {
		expect(code).not.toContain('\'sort\': sort');
	});

	it('event_dictionary is emitted', () => {
		expect(code).toContain('event_dictionary = {');
	});

	it('_EventBus class is emitted', () => {
		expect(code).toContain('class _EventBus:');
	});

	it('_EventAdapter class is emitted', () => {
		expect(code).toContain('class _EventAdapter:');
	});

	it('create_event_bus function is emitted', () => {
		expect(code).toContain('def create_event_bus(');
	});

	it('factory returns event_adapter key', () => {
		expect(code).toContain('\'event_adapter\': event_adapter');
	});

	it('no pydash in traffic input either', async () => {
		const trafficCode = await generateAutomata({
			input: trafficInput,
			automataName: 'TrafficLight',
			lang: ModuleNames.Python,
		});
		expect(trafficCode).not.toContain('pydash');
	});
});

describe('python codegen - builtin functions structural', async () => {
	const fnInput = `stateDiagram-v2
	[*] --> Active: Start
	Active --> Active: Update
note left of Active
	+Init
	#{ doubled = 0 } <= mult($val=0, 2)
	#{ clamped = 0 } <= if(isGreater($v=0, 100), 100, $v=0)
end note
`;

	const code = await generateAutomata({
		input: fnInput,
		automataName: 'BuiltinFns',
		lang: ModuleNames.Python,
	});

	it('generates mult call in reducer', () => {
		expect(code).toContain('function_dictionary[\'mult\']');
	});

	it('generates is_greater call in reducer', () => {
		expect(code).toContain('function_dictionary[\'is_greater\']');
	});

	it('generates _if call in reducer', () => {
		expect(code).toContain('function_dictionary[\'_if\']');
	});
});

describe('python codegen - define directive structural', async () => {
	const defineInput = `stateDiagram-v2
	[*] --> S: go
	S --> S: next
note left of S
	+Init
	define/double(x) => mult(x, 2)
	#{ result = 0 } <= double($n=0)
end note
`;

	const code = await generateAutomata({
		input: defineInput,
		automataName: 'DefineTest',
		lang: ModuleNames.Python,
	});

	it('registers user-defined double function', () => {
		expect(code).toContain('function_dictionary[\'double\']');
	});

	it('double calls mult', () => {
		expect(code).toContain('function_dictionary[\'mult\']');
	});
});

describe('python codegen - inject functions', async () => {
	const injectPath = path.resolve(dirname, 'fixtures/injects/correctFunctions.py');
	const code = await generateAutomata({
		input: trafficInput,
		automataName: 'TrafficLight',
		lang: ModuleNames.Python,
		injects: injectPath,
	});

	it('includes injected function assignment', () => {
		expect(code).toContain('function_dictionary[\'triple\']');
	});

	it('injected function body references mult', () => {
		expect(code).toContain('function_dictionary[\'mult\']');
	});
});

const eventAdapterInput = `stateDiagram-v2
	[*] --> Idle: Reset
	Idle --> Active: Trigger
note left of Idle
	+Init
	subscribe/BusReady Trigger
end note
note left of Active
	emit/FsmDone
end note
`;

describe('python codegen - event adapter structural', async () => {
	const code = await generateAutomata({
		input: eventAdapterInput,
		automataName: 'EventFsm',
		lang: ModuleNames.Python,
	});

	it('emits event_adapter = _EventAdapter()', () => {
		expect(code).toContain('event_adapter = _EventAdapter()');
	});

	it('wires add_event_listener for subscribe', () => {
		expect(code).toContain('event_adapter.add_event_listener');
	});

	it('wires add_event_emitter for emit', () => {
		expect(code).toContain('event_adapter.add_event_emitter');
	});

	it('event_adapter in factory return dict', () => {
		expect(code).toContain('\'event_adapter\': event_adapter');
	});

	it('create_event_bus function is emitted', () => {
		expect(code).toContain('def create_event_bus(');
	});

	it('_EventBus class is emitted', () => {
		expect(code).toContain('class _EventBus:');
	});

	it('_EventAdapter class is emitted', () => {
		expect(code).toContain('class _EventAdapter:');
	});

	it('busReady event in event_dictionary', () => {
		expect(code).toContain('BusReady');
	});

	it('fsmDone event in event_dictionary', () => {
		expect(code).toContain('FsmDone');
	});
});

describeExec('python codegen - inject functions execution', async () => {
	const injectPath = path.resolve(dirname, 'fixtures/injects/correctFunctions.py');
	await generateAndSave(
		{ input: trafficInput, automataName: 'TrafficLight', lang: ModuleNames.Python, injects: injectPath },
		'py_inject',
	);

	const pyFile = path.join(generatedDir, 'py_inject_generated.py');

	it('generated inject file exists', () => {
		expect(fs.existsSync(pyFile)).toBe(true);
	});

	it('injected triple function triples a value', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_inject_generated import function_dictionary
result = function_dictionary['triple'](3)
assert result == 9, f"Expected 9, got {result}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});
});

describeExec('python codegen - execution', async () => {
	await generateAndSave(
		{ input: trafficInput, automataName: 'TrafficLight', lang: ModuleNames.Python },
		'py_traffic',
	);

	const pyFile = path.join(generatedDir, 'py_traffic_generated.py');

	it('generated file exists', () => {
		expect(fs.existsSync(pyFile)).toBe(true);
	});

	it('factory creates instance with correct initial state', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, states_dictionary
fsm = create_traffic_light()
assert fsm['state']() == states_dictionary['Off'], f"Expected Off, got {fsm['state']()}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('dispatch transitions state from Off to Red', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, states_dictionary, actions_dictionary
fsm = create_traffic_light()
fsm['dispatch']({'action': actions_dictionary['Switch'], 'payload': {}})
assert fsm['state']() == states_dictionary['Red'], f"Expected Red, got {fsm['state']()}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('dispatch increments current_cycle', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, actions_dictionary
fsm = create_traffic_light()
assert fsm['current_cycle']() == 1
fsm['dispatch']({'action': actions_dictionary['Switch'], 'payload': {}})
assert fsm['current_cycle']() == 2, f"Expected 2, got {fsm['current_cycle']()}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('counter increments on each dispatch via coalesce/inc', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, actions_dictionary
fsm = create_traffic_light()
fsm['dispatch']({'action': actions_dictionary['Switch'], 'payload': {}})
fsm['dispatch']({'action': actions_dictionary['Switch'], 'payload': {}})
ctx = fsm['get_context']()['context']
assert ctx['counter'] == 2, f"Expected 2, got {ctx['counter']}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('unknown action does not change state', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, states_dictionary
fsm = create_traffic_light()
before = fsm['state']()
before_cycle = fsm['current_cycle']()
fsm['dispatch']({'action': -999, 'payload': {}})
assert fsm['state']() == before, f"State changed unexpectedly"
assert fsm['current_cycle']() == before_cycle
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('paused machine queues dispatches', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, states_dictionary, actions_dictionary
fsm = create_traffic_light()
fsm['pause']()
fsm['dispatch']({'action': actions_dictionary['Switch'], 'payload': {}})
assert fsm['state']() == states_dictionary['Off'], f"Expected Off while paused"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('resume flushes queued dispatches', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, states_dictionary, actions_dictionary
fsm = create_traffic_light()
fsm['pause']()
fsm['dispatch']({'action': actions_dictionary['Switch'], 'payload': {}})
fsm['resume']()
assert fsm['state']() == states_dictionary['Red'], f"Expected Red after resume, got {fsm['state']()}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('disabled machine ignores dispatches', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, states_dictionary, actions_dictionary
fsm = create_traffic_light()
fsm['disable']()
fsm['dispatch']({'action': actions_dictionary['Switch'], 'payload': {}})
assert fsm['state']() == states_dictionary['Off'], f"Expected Off while disabled"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});
});

describeExec('python codegen - builtin functions execution', async () => {
	it('preserves initial context keys and evaluates initial values with the instance cycle', async () => {
		const input = `stateDiagram-v2
[*] --> Ready
note right of Ready
+Init
#{nullable='contains null',enabled,disabled,cycle}
#{enabled,disabled,cycle} <= isEqual(1,1), isEqual(1,2), _currentCycle()
end note`;
		await generateAndSave({ input, automataName: 'InitialValues', lang: ModuleNames.Python }, 'py_initial_values');
		const script = `
from py_initial_values_generated import create_initial_values
fsm = create_initial_values()
assert fsm['context']() == {'nullable': 'contains null', 'enabled': True, 'disabled': False, 'cycle': 1}, fsm['context']()
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});

	const fnInput = `stateDiagram-v2
	[*] --> Active: Start
	Active --> Active: Update
note left of Active
	+Init
	#{ doubled = 0 } <= mult($val=0, 2)
	#{ clamped = 0 } <= if(isGreater($v=0, 100), 100, $v=0)
end note
`;
	await generateAndSave(
		{ input: fnInput, automataName: 'PyBuiltins', lang: ModuleNames.Python },
		'py_builtins',
	);

	it('mult builtin computes correctly', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_builtins_generated import create_py_builtins, actions_dictionary
fsm = create_py_builtins()
fsm['dispatch']({'action': actions_dictionary['Update'], 'payload': {'val': 5, 'v': 42}})
ctx = fsm['get_context']()['context']
assert ctx['doubled'] == 10, f"Expected 10, got {ctx['doubled']}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('isGreater + if builtins clamp correctly', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_builtins_generated import create_py_builtins, actions_dictionary
fsm = create_py_builtins()
fsm['dispatch']({'action': actions_dictionary['Update'], 'payload': {'val': 1, 'v': 150}})
ctx = fsm['get_context']()['context']
assert ctx['clamped'] == 100, f"Expected 100, got {ctx['clamped']}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});
});

describeExec('python codegen - define directive execution', async () => {
	const defineInput = `stateDiagram-v2
	[*] --> S: go
	S --> S: next
note left of S
	+Init
	define/double(x) => mult(x, 2)
	#{ result = 0 } <= double($n=0)
end note
`;
	await generateAndSave(
		{ input: defineInput, automataName: 'PyDefine', lang: ModuleNames.Python },
		'py_define',
	);

	it('user-defined double function computes correctly', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_define_generated import create_py_define, actions_dictionary
fsm = create_py_define()
fsm['dispatch']({'action': actions_dictionary['next'], 'payload': {'n': 7}})
ctx = fsm['get_context']()['context']
assert ctx['result'] == 14, f"Expected 14, got {ctx['result']}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});
});

describeExec('python codegen - helper functions execution', async () => {
	it('get_state returns correct state value', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import get_state, states_dictionary
result = get_state('Off')
assert result == states_dictionary['Off'], f"Expected Off hash, got {result}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('get_action returns correct action value', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import get_action, actions_dictionary
result = get_action('Switch')
assert result == actions_dictionary['Switch'], f"Expected Switch hash, got {result}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('create_action returns correct action packet', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_action, actions_dictionary
ap = create_action('Switch', {'x': 1})
assert ap['action'] == actions_dictionary['Switch'], f"Expected Switch action"
assert ap['payload'] == {'x': 1}, f"Expected payload"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('has_state returns True for current state', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, has_state
fsm = create_traffic_light()
assert has_state(fsm, 'Off') == True, f"Expected True"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('has_state returns False for non-current state', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_traffic_generated import create_traffic_light, has_state
fsm = create_traffic_light()
assert has_state(fsm, 'Red') == False, f"Expected False"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});
});

// Diagrams for event bus tests
// Sender: Off -> On (Send action); On state emits FsmSignal
const senderInput = `stateDiagram-v2
	[*] --> Off: Reset
	Off --> On: Send
note left of Off
	+Init
end note
note left of On
	emit/FsmSignal
end note
`;

// Receiver: Idle -> Active (Trigger action); subscribes to FsmSignal -> Trigger
const receiverInput = `stateDiagram-v2
	[*] --> Idle: Reset
	Idle --> Active: Trigger
note left of Idle
	+Init
	subscribe/FsmSignal Trigger
	subscribe/receiverOnly Reset
end note
`;

describeExec('python codegen - event bus execution: subscribe triggers transition', async () => {
	await generateAndSave(
		{ input: senderInput, automataName: 'Sender', lang: ModuleNames.Python },
		'py_sender',
	);
	await generateAndSave(
		{ input: receiverInput, automataName: 'Receiver', lang: ModuleNames.Python },
		'py_receiver',
	);

	it('create_event_bus wires two automatas', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_receiver_generated import create_receiver, states_dictionary, create_event_bus
bus, autos, cleanup = create_event_bus('test', {'r': create_receiver})
assert autos['r']['state']() == states_dictionary['Idle'], f"Expected Idle"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('checks eventful factories before attaching and accepts an eventless factory', () => {
		const script = `
from py_receiver_generated import create_event_bus, create_receiver, event_dictionary, has_state
attached = []
machine = create_receiver()
def attach(listener):
    attached.append(listener)
    return lambda: attached.remove(listener)
machine['on_emitted_events'] = attach
outdated = create_receiver()
del outdated['on_emitted_events']
try:
    create_event_bus('sessions', {'first': lambda: machine, 'outdated': lambda: outdated})
except TypeError as error:
    assert 'outdated' in str(error) and 'on_emitted_events' in str(error), error
else:
    raise AssertionError('Expected an incompatible eventful factory to fail')
assert attached == []
outdated['on_emitted_events'] = lambda listener: None
def replay(listener):
    listener([{'event': event_dictionary['FsmSignal'], 'meta': {}}])
    return attach(listener)
try:
    create_event_bus('sessions', {
        'first': lambda: machine, 'replays': lambda: {'on_emitted_events': replay}, 'outdated': lambda: outdated,
    })
except TypeError as error:
    assert 'unsubscribe' in str(error), error
else:
    raise AssertionError('Expected an invalid unsubscribe function to fail')
assert attached == []
assert has_state(machine, 'Idle')
try:
    create_event_bus('invalid', {'first': lambda: machine, 'broken': lambda: {'on_emitted_events': 123}})
except TypeError as error:
    assert 'broken' in str(error), error
else:
    raise AssertionError('Expected an invalid emission hook to fail')
assert attached == []
bus, machines, cleanup = create_event_bus('external', {
    'empty': lambda: {}, 'emitOnly': lambda: {'on_emitted_events': attach},
})
seen = []
event = {'event': 123, 'meta': {}}
bus.subscribe(event['event'], seen.append)
publish, = attached
publish([event])
assert seen == [event]
cleanup()
assert attached == []
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});

	it('routes shared and receiver-only Events across independently generated modules', () => {
		const script = `
import py_sender_generated as sender
import py_receiver_generated as receiver

class ExternalAdapter:
    def handle_event(self, event):
        return [event] if event['event'] == -1 else []

external_actions = []
def external():
    return {
        'event_adapter': ExternalAdapter(),
        'dispatch': external_actions.append,
        'on_emitted_events': lambda callback: lambda: None,
    }

bus, machines, cleanup = sender.create_event_bus('independent', {
    'sender': sender.create_sender, 'receiver': receiver.create_receiver, 'external': external,
})
assert 'receiverOnly' not in sender.event_dictionary
assert sender.event_dictionary['FsmSignal'] == receiver.event_dictionary['FsmSignal']
private_event = {'event': receiver.event_dictionary['receiverOnly'], 'meta': {}}
seen = []
bus.subscribe(private_event['event'], seen.append)
machines['sender']['dispatch'](sender.create_action('Send', {}))
assert receiver.has_state(machines['receiver'], 'Active')
bus.dispatch(private_event)
assert receiver.has_state(machines['receiver'], 'Idle')
external_event = {'event': -1, 'meta': {}}
bus.dispatch(external_event)
assert external_actions == [external_event]
machines['external']['event_adapter'] = None
bus.dispatch(external_event)
assert external_actions == [external_event]
machines['external']['event_adapter'] = ExternalAdapter()
cleanup()
bus.dispatch(external_event, private_event)
assert external_actions == [external_event]
assert seen == [private_event, private_event]
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});

	it('dispatching FsmSignal event triggers Receiver Trigger action', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_receiver_generated import create_receiver, states_dictionary, event_dictionary, create_event_bus
bus, autos, cleanup = create_event_bus('test', {'r': create_receiver})
bus.dispatch({'event': event_dictionary['FsmSignal'], 'meta': {}})
assert autos['r']['state']() == states_dictionary['Active'], f"Expected Active, got {autos['r']['state']()}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('maps incoming Event Meta into the Action Payload used by the receiver', async () => {
		const input = `stateDiagram-v2
[*] --> Idle
Idle --> Active: Move
note right of Idle
+Init
subscribe/mapped Move ($value, $label) <= ($original=$alternate, $text='default')
subscribe/sameName Move ($value)
subscribe/bare Move
end note
note right of Active
#{count, label} <= $value, $label
end note
`;
		await generateAndSave({ input, automataName: 'Receiver', lang: ModuleNames.Python }, 'py_subscribe_meta');
		const script = `
from py_subscribe_meta_generated import actions_dictionary, create_event_bus, create_receiver, event_dictionary
bus, machines, cleanup = create_event_bus('test', {'receiver': create_receiver})
receiver = machines['receiver']
adapter = receiver['event_adapter']

def payload(name, meta):
    action, = adapter.handle_event({'event': event_dictionary[name], 'meta': meta})
    assert action['action'] == actions_dictionary['Move']
    return action['payload']

assert payload('mapped', {'original': 0, 'alternate': 99, 'text': ''}) == {'value': 0, 'label': ''}
assert payload('mapped', {'original': None, 'alternate': 2}) == {'value': 2, 'label': 'default'}
assert payload('mapped', None) == {'value': None, 'label': 'default'}
assert payload('sameName', {'value': False})['value'] is False
assert payload('bare', {'unused': 1}) == {}
bus.dispatch({'event': event_dictionary['mapped'], 'meta': {'original': 3, 'text': 'ready'}})
assert receiver['context']() == {'count': 3, 'label': 'ready'}
cleanup()
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});

	it('cleanup unsubscribes all handlers - dispatch after cleanup has no effect', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_receiver_generated import create_receiver, states_dictionary, event_dictionary, create_event_bus
bus, autos, cleanup = create_event_bus('test', {'r': create_receiver})
cleanup()
bus.dispatch({'event': event_dictionary['FsmSignal'], 'meta': {}})
assert autos['r']['state']() == states_dictionary['Idle'], f"Expected Idle after cleanup, got {autos['r']['state']()}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('dispatch returns a detached snapshot of its own transition even after reentrant delivery', () => {
		const script = `
import py_sender_generated as sender
machine = sender.create_sender()
send = sender.create_action('Send', {})
reset = sender.create_action('Reset', {})

def check(result, expected):
    assert result == {'state': sender.get_state(expected), 'context': {}}, result
    result['context']['external'] = True
    assert machine['context']() == {}

machine['pause']()
check(machine['dispatch'](send), 'Off')
machine['disable'](True)
machine['resume']()
check(machine['dispatch'](send), 'Off')
machine['enable']()
check(machine['dispatch']({'action': -1, 'payload': {}}), 'Off')
check(machine['dispatch'](send), 'On')
check(machine['dispatch'](send), 'On')
machine['dispatch'](reset)
machine['on_emitted_events'](lambda events: machine['dispatch'](reset))
check(machine['dispatch'](send), 'On')
assert sender.has_state(machine, 'Off')
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});

	it('destroy disconnects queued Actions and bus traffic in both directions', () => {
		const script = `
import py_sender_generated as sender
import py_receiver_generated as receiver
bus, machines, cleanup = sender.create_event_bus('teardown', {
    'sender': sender.create_sender, 'receiver': receiver.create_receiver, 'live': receiver.create_receiver,
})
machine = machines['sender']
signal = sender.event_dictionary['FsmSignal']
events = []
batches = []
bus.subscribe(signal, events.append)
unsubscribe = machine['on_emitted_events'](batches.append)
send = sender.create_action('Send', {})
machine['pause']()
machine['dispatch'](send)
machine['destroy']()
machine['resume']()
assert sender.has_state(machine, 'Off')
machines['receiver']['destroy']()
bus.dispatch({'event': signal, 'meta': {}})
assert receiver.has_state(machines['receiver'], 'Idle')
assert receiver.has_state(machines['live'], 'Active')
machine['event_adapter'].add_event_emitter(sender.get_state('On'), lambda transition: {'event': signal})
machine['dispatch'](send)
assert len(events) == 1 and not batches, (events, batches)
unsubscribe()
cleanup()
cleanup()
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});

	it('starts listeners registered during delivery on the next Event', () => {
		const script = `
from py_receiver_generated import actions_dictionary, create_receiver, event_dictionary
adapter = create_receiver()['event_adapter']
event = {'event': event_dictionary['FsmSignal'], 'meta': {}}
trigger = actions_dictionary['Trigger']

def register_late(_event):
    adapter.add_event_listener(event['event'], lambda ev: {'action': trigger, 'payload': {'late': True}})

adapter.add_event_listener(event['event'], register_late)
generated = {'action': trigger, 'payload': {}}
assert adapter.handle_event(event) == [generated]
assert adapter.handle_event(event) == [generated, {'action': trigger, 'payload': {'late': True}}]
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});
});

describeExec('python codegen - event bus execution: emit propagates to second FSM', async () => {
	it('dispatching Send action on Sender emits FsmSignal which transitions Receiver', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_sender_generated import create_sender, actions_dictionary as sender_actions, event_dictionary
from py_receiver_generated import create_receiver, states_dictionary as recv_states, create_event_bus
bus, autos, cleanup = create_event_bus('test', {'s': create_sender, 'r': create_receiver})
autos['s']['dispatch']({'action': sender_actions['Send'], 'payload': {}})
assert autos['r']['state']() == recv_states['Active'], f"Expected Active, got {autos['r']['state']()}"
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});
});

describeExec('python codegen - emitted metadata defaults', () => {
	it('delivers the trailing sessionStarted metadata default', async () => {
		await generateAndSave({ input: templates.sessionStarted, automataName: 'Session', lang: ModuleNames.Python }, 'py_session_started');
		const script = `
from py_session_started_generated import create_event_bus, create_session, event_dictionary
for token in ('abc', '', None):
    bus, machines, cleanup = create_event_bus('sessions', {'session': create_session})
    delivered = []
    started = event_dictionary['sessionStarted']
    bus.subscribe(started, delivered.append)
    if token is not None:
        bus.dispatch({'event': event_dictionary['setToken'], 'meta': {'token': token}})
    assert machines['session']['context']() == ({} if token is None else {'authToken': token})
    bus.dispatch({'event': event_dictionary['login'], 'meta': {}})
    assert delivered == [{'event': started, 'meta': {'tok': token, 'exp': 'never'}}], delivered
    cleanup()
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});
});

describeExec('python codegen - multiple emit and subscribe declarations', () => {
	it('runs every declaration in order and preserves each emission\'s metadata', async () => {
		await generateAndSave({ input: templates.multipleEmits, automataName: 'Emitter', lang: ModuleNames.Python }, 'py_multi_emit');
		const script = `
from py_multi_emit_generated import create_event_bus, create_emitter, event_dictionary, states_dictionary
bus, machines, cleanup = create_event_bus('multi-emit', {'emitter': create_emitter})
machine = machines['emitter']
seen = []
for name in ('First', 'Second'):
    bus.subscribe(event_dictionary[name], lambda event, name=name: seen.append((name, event['meta'])))
adapter = machine['event_adapter']
def runtime(transition):
    adapter.add_event_emitter(transition['state'], lambda next_transition: {'event': event_dictionary['First'], 'meta': {'value': 'late'}})
    return [{'event': event_dictionary['Second'], 'meta': {'value': 'runtime'}}]
adapter.add_event_emitter(states_dictionary['Active'], runtime)
bus.dispatch({'event': event_dictionary['begin'], 'meta': {}})
assert machine['state']() == states_dictionary['Active']
assert adapter.handle_transition(machine['get_context']())[-1]['meta'] == {'value': 'late'}
cycle = machine['current_cycle']()
bus.dispatch({'event': event_dictionary['finish'], 'meta': {}})
assert machine['state']() == states_dictionary['Archived']
assert machine['current_cycle']() == cycle + 2
assert seen == [
    ('First', {'value': 0, 'expires': 'never'}),
    ('Second', {'value': 'second'}),
    ('First', {'value': 3, 'copied': 0}),
    ('Second', {'value': 'runtime'})
], seen
cleanup()
`;
		execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, timeout: 10000 });
	});
});

describeExec('python codegen - event bus order', () => {
	it.each([
		{ order: undefined, expected: [1, 2, 3] },
		{ order: 'lifo' as const, expected: [2, 3, 1] },
	])('delivers pending and nested events in $order order', async ({ order, expected }) => {
		const file = `py_order_${order ?? 'default'}`;
		await generateAndSave({
			input: trafficInput,
			automataName: 'TrafficLight',
			lang: ModuleNames.Python,
			eventBusOrder: order,
		}, file);
		const script = `
from ${file}_generated import create_event_bus
bus, _, _ = create_event_bus('order', {})
seen = []
def capture(event):
    seen.append(event['event'])
    if len(seen) == 1:
        bus.dispatch({'event': 3})
for event_id in (1, 2, 3):
    bus.subscribe(event_id, capture)
bus.dispatch({'event': 1}, {'event': 2})
print(seen)
`;
		const output = execFileSync(pythonCmd!, ['-c', script], { cwd: generatedDir, encoding: 'utf8', timeout: 10000 });
		expect(JSON.parse(output)).toEqual(expected);
	});
});

describeExec('python codegen - event dispatch sequence', async () => {
	it('cascading: Sender dispatch -> emit -> Receiver transition in one bus.dispatch call', () => {
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_sender_generated import create_sender, actions_dictionary as sa, event_dictionary
from py_receiver_generated import create_receiver, states_dictionary as rs, create_event_bus
bus, autos, cleanup = create_event_bus('combined', {'s': create_sender, 'r': create_receiver})
before_r_cycle = autos['r']['current_cycle']()
autos['s']['dispatch']({'action': sa['Send'], 'payload': {}})
after_r_cycle = autos['r']['current_cycle']()
assert after_r_cycle == before_r_cycle + 1, f'Receiver cycle did not increment: {before_r_cycle} -> {after_r_cycle}'
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});

	it('no infinite loop: single dispatch causes exactly one transition, no cascade', () => {
		// Receiver subscribes to FsmSignal -> Trigger; Active has no emitter.
		// One dispatch must result in exactly one cycle - no cascading loop.
		const script = `
import sys
sys.path.insert(0, r'${generatedDir}')
from py_receiver_generated import create_receiver, states_dictionary, event_dictionary, create_event_bus
bus, autos, cleanup = create_event_bus('test', {'r': create_receiver})
bus.dispatch({'event': event_dictionary['FsmSignal'], 'meta': {}})
assert autos['r']['current_cycle']() == 2, f'Expected cycle 2, got {autos["r"]["current_cycle"]()}'
assert autos['r']['state']() == states_dictionary['Active'], f'Expected Active'
print('ok')
`.trim();
		const out = execFileSync(pythonCmd!, ['-c', script.replace(/\n/g, '; ')], { encoding: 'utf8', timeout: 10000 });
		expect(out.trim()).toBe('ok');
	});
});
