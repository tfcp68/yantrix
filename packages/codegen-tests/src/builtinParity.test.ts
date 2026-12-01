import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import { expect, it, vi } from 'vitest';
import { generateAndSave } from './fixtures/utils.js';

const diagram = `stateDiagram-v2
[*] --> Idle: Init
Idle --> Seed: Load
Seed --> Result: Evaluate
note left of Idle
  +Init
end note
note left of Seed
  #{settings} <= $base
end note
note left of Result
  #{head, tail, emptyHead, emptyTail} <= first($items), last($items), first($empty), last($empty)
  #{zero, nonzero} <= isZero($zero), isZero($other)
  #{coin, bounded, choice} <= random(), random(3, 5), weightedRandom($weights)
  #{pairs, both, either} <= zip($items, $short), all($yes, $no), any($yes, $no)
  #{settings} <= merge(#settings, $patch, $lastPatch)
end note`;

it.each([
	[ModuleNames.JavaScript, 'js'],
	[ModuleNames.TypeScript, 'ts'],
	[ModuleNames.PureJavaScript, 'js'],
	[ModuleNames.PureTypeScript, 'js'],
] as const)('executes documented built-ins and preserves reducer inputs in %s', async (lang, ext) => {
	const fixture = `builtin_parity_${lang.replaceAll('-', '_')}`;
	await generateAndSave({ input: diagram, automataName: 'BuiltinParity', lang }, fixture);
	const file = fileURLToPath(new URL(`./fixtures/generated/${fixture}_generated.${ext}`, import.meta.url));
	const mod = await import(file);
	const machine = mod.BuiltinParity ? new mod.BuiltinParity() : mod.createBuiltinParity();
	const base = Object.freeze({ nested: Object.freeze({ keep: true, change: 1 }), list: Object.freeze([1]) });
	const patch = Object.freeze({ nested: Object.freeze({ change: 2 }), added: Object.freeze({ a: 2 }) });
	const lastPatch = Object.freeze({ added: Object.freeze({ b: 3 }), list: Object.freeze([3]) });
	const previous = machine.dispatch({ action: mod.actionsDictionary.Load, payload: { base } }).context;

	const draw = vi.spyOn(Math, 'random').mockReturnValue(0.75);
	try {
		const result = machine.dispatch({
			action: mod.actionsDictionary.Evaluate,
			payload: {
				items: [0, false],
				empty: [],
				short: [1],
				zero: -0,
				other: -1,
				yes: true,
				no: false,
				weights: { a: 1, b: 3 },
				patch,
				lastPatch,
			},
		}).context;
		expect(result).toStrictEqual({
			head: 0,
			tail: false,
			emptyHead: null,
			emptyTail: null,
			zero: true,
			nonzero: false,
			coin: 1,
			bounded: 4,
			choice: 'b',
			pairs: [[0, 1], [false, undefined]],
			both: false,
			either: true,
			settings: { nested: { keep: true, change: 2 }, added: { a: 2, b: 3 }, list: [3] },
		});
		expect(result.settings).not.toBe(previous.settings);
	} finally {
		draw.mockRestore();
	}
	expect(previous.settings).toStrictEqual({ nested: { keep: true, change: 1 }, list: [1] });
	expect(patch).toStrictEqual({ nested: { change: 2 }, added: { a: 2 } });
	expect(lastPatch).toStrictEqual({ added: { b: 3 }, list: [3] });
});
