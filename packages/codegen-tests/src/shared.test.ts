import { execFileSync, execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { describe, expect, it } from 'vitest';
import { runBehaviorSuite, TBehaviorSpec, wrapFunctoryFactory } from './fixtures/behaviorSuite.js';
import { generateAndSave, generateAndSaveFiles, IFSMInstanceBase, wrapInstance } from './fixtures/utils.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const genPath = (name: string) => path.resolve(dirname, 'fixtures/generated', name);

// Minimal 3-state circular diagram — no context, no events
const diagram = `stateDiagram-v2
  [*] --> A: GO
  A --> B: STEP
  B --> C: STEP
  C --> A: STEP
note left of [*]
+Init
end note
`;

const AUTOMATA_NAME = 'SharedSpec';

// stateSequence starts from A (the first real state, after dispatching GO once)
const spec: TBehaviorSpec = {
	diagram,
	automataName: AUTOMATA_NAME,
	stateSequence: ['A', 'B', 'C', 'A'],
	actionName: 'STEP',
};

// ─── JS ──────────────────────────────────────────────────────────────────────

describe('shared behavior - JavaScript', async () => {
	await generateAndSave({ input: diagram, automataName: AUTOMATA_NAME, lang: ModuleNames.JavaScript }, 'shared_js');
	const mod = await import(genPath('shared_js_generated.js'));
	const { SharedSpec, actionsDictionary, statesDictionary } = mod as {
		SharedSpec: new () => IFSMInstanceBase;
		actionsDictionary: Record<string, number>;
		statesDictionary: Record<string, number>;
	};

	runBehaviorSuite(
		spec,
		() => {
			const inst = wrapInstance(new SharedSpec());
			inst.dispatch({ action: actionsDictionary.GO!, payload: {} });
			return inst;
		},
		{ statesDictionary, actionsDictionary },
	);
});

// ─── TypeScript ───────────────────────────────────────────────────────────────

describe('shared behavior - TypeScript', async () => {
	await generateAndSave({ input: diagram, automataName: AUTOMATA_NAME, lang: ModuleNames.TypeScript }, 'shared_ts');
	const mod = await import(genPath('shared_ts_generated.ts'));
	const { SharedSpec, actionsDictionary, statesDictionary } = mod as {
		SharedSpec: new () => IFSMInstanceBase;
		actionsDictionary: Record<string, number>;
		statesDictionary: Record<string, number>;
	};

	runBehaviorSuite(
		spec,
		() => {
			const inst = wrapInstance(new SharedSpec());
			inst.dispatch({ action: actionsDictionary.GO!, payload: {} });
			return inst;
		},
		{ statesDictionary, actionsDictionary },
	);
});

// ─── PureJavaScript ───────────────────────────────────────────────────────────

describe('shared behavior - PureJavaScript', async () => {
	await generateAndSave({ input: diagram, automataName: AUTOMATA_NAME, lang: ModuleNames.PureJavaScript }, 'shared_purejs');
	const mod = await import(genPath('shared_purejs_generated.js'));
	const { createSharedSpec, actionsDictionary, statesDictionary } = mod as {
		createSharedSpec: () => IFSMInstanceBase;
		actionsDictionary: Record<string, number>;
		statesDictionary: Record<string, number>;
	};

	runBehaviorSuite(
		spec,
		wrapFunctoryFactory(() => {
			const inst = createSharedSpec();
			inst.dispatch({ action: actionsDictionary.GO!, payload: {} });
			return inst;
		}),
		{ statesDictionary, actionsDictionary },
	);
});

// ─── PureTypeScript ───────────────────────────────────────────────────────────

describe('shared behavior - PureTypeScript', async () => {
	const entryPath = await generateAndSaveFiles(
		{ input: diagram, automataName: AUTOMATA_NAME, lang: ModuleNames.PureTypeScript },
		'shared_purets',
	);
	const mod = await import(entryPath);
	const { createSharedSpec, actionsDictionary, statesDictionary } = mod as {
		createSharedSpec: () => IFSMInstanceBase;
		actionsDictionary: Record<string, number>;
		statesDictionary: Record<string, number>;
	};

	runBehaviorSuite(
		spec,
		wrapFunctoryFactory(() => {
			const inst = createSharedSpec();
			inst.dispatch({ action: actionsDictionary.GO!, payload: {} });
			return inst;
		}),
		{ statesDictionary, actionsDictionary },
	);
});

// ─── Python ───────────────────────────────────────────────────────────────────

function isPythonAvailable(): string | null {
	for (const cmd of ['python3', 'python']) {
		try {
			execSync(`${cmd} --version`, { stdio: 'ignore' });
			return cmd;
		} catch {
			// try next
		}
	}
	return null;
}

const pythonCmd = isPythonAvailable();
const describeExec = pythonCmd ? describe : describe.skip;
const generatedDir = genPath('');

const partialReducerDiagram = `stateDiagram-v2
[*] --> Idle: Init
Idle --> Seeded: Seed
Seeded --> Mapped: Map
note left of Idle
  +Init
end note
note left of Seeded
  #{property1, property2, property3, zero, off, blank, priorNull, written} <= $a, $b, $c, $zero, $off, $blank, $priorNull, $old
end note
note left of Mapped
  #{written} <= $replacement
  #{property1, property2, property3, zero, off, blank, priorNull, firstSeen, withDefault = 99, written} <= #property2, #property3
end note`;

const seedValues = { a: 11, b: 22, c: 33, zero: 0, off: false, blank: '', priorNull: null, old: 'before' };
const partialSteps = [
	{ action: 'Seed', payload: seedValues },
	{ action: 'Map', payload: { replacement: 'after' } },
];

describe.each([
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.TypeScript, 'ts'],
	[ModuleNames.PureJavaScript, 'js'],
	[ModuleNames.PureTypeScript, 'js'],
	[ModuleNames.Python, 'py'],
] as const)('partial reducer in %s', (lang, ext) => {
	const test = it.skipIf(lang === ModuleNames.Python && !pythonCmd);

	async function runSteps(
		name: string,
		input: string,
		steps: { action: string; payload: Record<string, unknown> }[],
	) {
		const fixture = `${name}_${lang.replaceAll('-', '_')}`;
		await generateAndSave({ input, automataName: 'ReducerProbe', lang }, fixture);
		const file = genPath(`${fixture}_generated.${ext}`);
		if (lang === ModuleNames.Python) {
			const program = `
import json, runpy, sys
module = runpy.run_path(sys.argv[1])
machine = module['create_reducer_probe']()
contexts = []
for step in json.load(sys.stdin):
    action = module['actions_dictionary'][step['action']]
    snapshot = machine['dispatch']({'action': action, 'payload': step['payload']})
    contexts.append(snapshot['context'])
print(json.dumps(contexts))
`;
			return JSON.parse(execFileSync(pythonCmd!, ['-B', '-c', program, file], {
				input: JSON.stringify(steps),
				encoding: 'utf8',
				timeout: 10000,
			}));
		}
		const mod = await import(file);
		const machine = mod.ReducerProbe ? new mod.ReducerProbe() : mod.createReducerProbe();
		return steps.map(({ action, payload }) =>
			machine.dispatch({ action: mod.actionsDictionary[action], payload }).context,
		);
	}

	test('maps sources in order and retains every unmatched target', async () => {
		const contexts = await runSteps('partial_reducer', partialReducerDiagram, partialSteps);
		const seeded = { property1: 11, property2: 22, property3: 33, zero: 0, off: false, blank: '', priorNull: null, written: 'before' };
		expect(contexts).toStrictEqual([
			seeded,
			{ ...seeded, property1: 22, property2: 33, written: 'after', firstSeen: null, withDefault: null },
		]);
	});

	test('applies defaults at reducer reads and paired targets', async () => {
		const diagram = `stateDiagram-v2
[*] --> Read: Set(amount = 41)
[*] --> Seed: Seed
note left of Read
  #{raw, effective} <= $amount, $amount = 3
  #{paired = 12, unpaired = 12} <= $amount
  #{shorthand = 12}
end note
note left of Seed
  #{raw, effective, paired}
  #{unpaired, shorthand} <= 7, 0
end note`;
		const contexts = await runSteps('reducer_defaults', diagram, [
			{ action: 'Set', payload: {} },
			{ action: 'Set', payload: { amount: null } },
			{ action: 'Set', payload: { amount: 0 } },
			{ action: 'Set', payload: { amount: 7 } },
			{ action: 'Seed', payload: {} },
			{ action: 'Set', payload: {} },
		]);
		const missing = { raw: null, effective: 3, paired: 12, unpaired: null, shorthand: 12 };
		expect(contexts).toStrictEqual([
			missing,
			missing,
			{ ...missing, raw: 0, effective: 0, paired: 0 },
			{ ...missing, raw: 7, effective: 7, paired: 7 },
			{ raw: 7, effective: 7, paired: 7, unpaired: 7, shorthand: 0 },
			{ ...missing, unpaired: 7, shorthand: 0 },
		]);
	});
});

// Only Active has a local outgoing transition. Idle and Parked still accept global actions.
const globalActionsDiagram = `stateDiagram-v2
  [*] --> Idle: Reset
  [*] --> Parked: Park
  [*] --> Parked: Stop
  [*] --> Active: Start
  Active --> Idle: Finish
  Active --> Idle: Park
  [*] --> Zero: ZeroOut
  state route <<choice>>
  [*] --> route: Route(value)
  route --> Zero: isEqual($value, 0)
  route --> Other
  note right of Idle
    +Init
  end note`;

const globalActionSteps = [
	['Park', {}, 'Parked'],
	['Finish', {}, 'Parked'],
	['Start', {}, 'Active'],
	['Finish', {}, 'Idle'],
	['Start', {}, 'Active'],
	['Park', {}, 'Idle'],
	['Start', {}, 'Active'],
	['Route', { value: 1 }, 'Other'],
	['Start', {}, 'Active'],
	['Stop', {}, 'Parked'],
	['Route', { value: 0 }, 'Zero'],
	['Route', { value: 1 }, 'Other'],
	['ZeroOut', {}, 'Zero'],
	['Reset', {}, 'Idle'],
] as const;

it.each([
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.TypeScript, 'ts'],
	[ModuleNames.PureJavaScript, 'js'],
	[ModuleNames.PureTypeScript, 'js'],
] as const)('dispatches every global action from target-only states in %s', async (lang, extension) => {
	const fixture = `global_actions_${lang}`;
	await generateAndSave({ input: globalActionsDiagram, automataName: 'GlobalActions', lang }, fixture);
	const mod = await import(genPath(`${fixture}_generated.${extension}`));
	const machine = mod.GlobalActions ? new mod.GlobalActions() : mod.createGlobalActions();
	expect(machine.state).toBe(mod.statesDictionary.Idle);
	for (const [action, payload, expected] of globalActionSteps) {
		machine.dispatch({ action: mod.actionsDictionary[action], payload });
		expect(machine.state, action).toBe(mod.statesDictionary[expected]);
	}
});

it.runIf(pythonCmd)('dispatches every global action from target-only states in Python', async () => {
	await generateAndSave({ input: globalActionsDiagram, automataName: 'GlobalActions', lang: ModuleNames.Python }, 'global_actions_py');
	const program = `
from global_actions_py_generated import create_global_actions, actions_dictionary, states_dictionary
machine = create_global_actions()
assert machine['state']() == states_dictionary['Idle']
for action, payload, expected in ${JSON.stringify(globalActionSteps)}:
    machine['dispatch']({'action': actions_dictionary[action], 'payload': payload})
    assert machine['state']() == states_dictionary[expected], action
`;
	execFileSync(pythonCmd!, ['-c', program], { cwd: generatedDir, timeout: 10000 });
});

describeExec('shared behavior - Python', async () => {
	await generateAndSave({ input: diagram, automataName: AUTOMATA_NAME, lang: ModuleNames.Python }, 'shared_py');

	function runPy(script: string): string {
		const normalized = script.trim()
			.replace(/\n/g, '; ')
			.replace(/"/g, '\\"');
		return execSync(`${pythonCmd} -c "${normalized}"`, { encoding: 'utf8', timeout: 10000 }).trim();
	}

	it('starts in initial state A after dispatching GO', () => {
		const out = runPy(`
import sys; sys.path.insert(0, r'${generatedDir}')
from shared_py_generated import create_shared_spec, states_dictionary, actions_dictionary
fsm = create_shared_spec()
fsm['dispatch']({'action': actions_dictionary['GO'], 'payload': {}})
assert fsm['state']() == states_dictionary['A'], f"Expected A, got {fsm['state']()}"
print('ok')
`);
		expect(out).toBe('ok');
	});

	it('after GO + STEP: state is B', () => {
		const out = runPy(`
import sys; sys.path.insert(0, r'${generatedDir}')
from shared_py_generated import create_shared_spec, states_dictionary, actions_dictionary
fsm = create_shared_spec()
fsm['dispatch']({'action': actions_dictionary['GO'], 'payload': {}})
fsm['dispatch']({'action': actions_dictionary['STEP'], 'payload': {}})
assert fsm['state']() == states_dictionary['B'], f"Expected B, got {fsm['state']()}"
print('ok')
`);
		expect(out).toBe('ok');
	});

	it('after GO + STEP + STEP: state is C', () => {
		const out = runPy(`
import sys; sys.path.insert(0, r'${generatedDir}')
from shared_py_generated import create_shared_spec, states_dictionary, actions_dictionary
fsm = create_shared_spec()
fsm['dispatch']({'action': actions_dictionary['GO'], 'payload': {}})
fsm['dispatch']({'action': actions_dictionary['STEP'], 'payload': {}})
fsm['dispatch']({'action': actions_dictionary['STEP'], 'payload': {}})
assert fsm['state']() == states_dictionary['C'], f"Expected C, got {fsm['state']()}"
print('ok')
`);
		expect(out).toBe('ok');
	});

	it('after GO + STEP x3: state is back to A', () => {
		const out = runPy(`
import sys; sys.path.insert(0, r'${generatedDir}')
from shared_py_generated import create_shared_spec, states_dictionary, actions_dictionary
fsm = create_shared_spec()
fsm['dispatch']({'action': actions_dictionary['GO'], 'payload': {}})
fsm['dispatch']({'action': actions_dictionary['STEP'], 'payload': {}})
fsm['dispatch']({'action': actions_dictionary['STEP'], 'payload': {}})
fsm['dispatch']({'action': actions_dictionary['STEP'], 'payload': {}})
assert fsm['state']() == states_dictionary['A'], f"Expected A (cycle), got {fsm['state']()}"
print('ok')
`);
		expect(out).toBe('ok');
	});

	it('get_epoch increments with each dispatch', () => {
		const out = runPy(`
import sys; sys.path.insert(0, r'${generatedDir}')
from shared_py_generated import create_shared_spec, actions_dictionary, get_epoch
fsm = create_shared_spec()
before = get_epoch()
fsm['dispatch']({'action': actions_dictionary['GO'], 'payload': {}})
assert get_epoch() == before + 1, f"Expected {before + 1}, got {get_epoch()}"
print('ok')
`);
		expect(out).toBe('ok');
	});

	it('has_state accepts string key', () => {
		const out = runPy(`
import sys; sys.path.insert(0, r'${generatedDir}')
from shared_py_generated import create_shared_spec, actions_dictionary, has_state
fsm = create_shared_spec()
fsm['dispatch']({'action': actions_dictionary['GO'], 'payload': {}})
assert has_state(fsm, 'A') == True, f"Expected True"
assert has_state(fsm, 'B') == False, f"Expected False"
print('ok')
`);
		expect(out).toBe('ok');
	});
});

const binaryDiagram = `stateDiagram-v2
state Route <<choice>>
[*] --> Idle: Start
Idle --> Route: Evaluate(value)
Route --> Yes: coalesce($value, 0)
Route --> No
note right of Idle
  +Init
end note
${['Yes', 'No'].map(state => `note right of ${state}
  #{choice, matched} <= if($value,'yes','no'), case(0,'wrong',$value,'yes','no')
end note`).join('\n')}`;

const binaryCases = [
	[true, true],
	[false, false],
	[0, false],
	[1, true],
	[-2, false],
	[0.25, false],
	[0.5, true],
	[0.75, true],
	[null, false],
] as const;

it.each([
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.TypeScript, 'ts'],
	[ModuleNames.PureJavaScript, 'js'],
	[ModuleNames.PureTypeScript, 'js'],
] as const)('uses Binary conditions for if, case and fork guards in %s', async (lang, ext) => {
	const fixture = `binary_${lang}`;
	await generateAndSave({ input: binaryDiagram, automataName: 'BinaryMachine', lang }, fixture);
	const mod = await import(genPath(`${fixture}_generated.${ext}`));
	const create = () => mod.BinaryMachine ? new mod.BinaryMachine() : mod.createBinaryMachine();
	for (const [value, expected] of binaryCases) {
		const machine = create();
		const { state, context } = machine.dispatch({ action: mod.actionsDictionary.Evaluate, payload: { value } });
		const label = expected ? 'yes' : 'no';
		expect(state, String(value)).toBe(mod.statesDictionary[expected ? 'Yes' : 'No']);
		expect(context).toEqual({ choice: label, matched: label });
	}
	for (const value of ['1', Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
		expect(() => create().dispatch({ action: mod.actionsDictionary.Evaluate, payload: { value } })).toThrow(/valid binary/);
	}
});

it.runIf(pythonCmd)('uses Binary conditions for if, case and fork guards in Python', async () => {
	await generateAndSave({ input: binaryDiagram, automataName: 'BinaryMachine', lang: ModuleNames.Python }, 'binary_python');
	const program = `
import json, sys
from binary_python_generated import create_binary_machine, actions_dictionary, states_dictionary, function_dictionary
for value, expected in json.load(sys.stdin):
    machine = create_binary_machine()
    snapshot = machine['dispatch']({'action': actions_dictionary['Evaluate'], 'payload': {'value': value}})
    label = 'yes' if expected else 'no'
    assert snapshot['state'] == states_dictionary['Yes' if expected else 'No'], value
    assert snapshot['context'] == {'choice': label, 'matched': label}, value
for invalid in ('1', float('nan'), float('inf'), float('-inf')):
    checks = (
        lambda: create_binary_machine()['dispatch']({'action': actions_dictionary['Evaluate'], 'payload': {'value': invalid}}),
        lambda: function_dictionary['_if'](invalid, 'yes', 'no'),
        lambda: function_dictionary['_case'](invalid, 'yes', 'no'),
    )
    for check in checks:
        try:
            check()
        except TypeError as error:
            assert 'valid binary' in str(error)
        else:
            raise AssertionError(f'Expected invalid Binary {invalid!r} to raise')
assert function_dictionary['_case']([[0.25, 'skip'], [[1, 'match']]], 'default') == 'match'
`;
	execFileSync(pythonCmd!, ['-c', program], { cwd: generatedDir, input: JSON.stringify(binaryCases), timeout: 10000 });
});
