import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateAutomataFiles, ModuleNames } from '@yantrix/codegen';
import { createStateDiagram, parseStateDiagram } from '@yantrix/mermaid-parser';
import { describe, expect, it } from 'vitest';

const operations = { Adder: 'add', Multiplier: 'mult' };

describe.each([ModuleNames.PureJavaScript, ModuleNames.PureTypeScript])('%s sibling runtimes', (outLang) => {
	it.each([['Adder', 'Multiplier'], ['Multiplier', 'Adder']] as const)(
		'executes both machines after generating %s then %s',
		async (first, second) => {
			const dir = mkdtempSync(join(tmpdir(), 'yantrix-pure-runtimes-'));
			try {
				writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
				for (const className of [first, second]) {
					const input = `stateDiagram-v2
						[*] --> Ready: Init
						Ready --> Result: Calculate
						note right of Ready
							+Init
						end note
						note right of Result
							#{ result } <= ${operations[className]}($left, $right)
						end note`;
					const diagram = await createStateDiagram(await parseStateDiagram(input));
					const files = await generateAutomataFiles(diagram, { outLang, className });
					expect(files[`${className}.runtime.js`]).toBeDefined();
					for (const [name, content] of Object.entries(files))
						writeFileSync(join(dir, name), content);
				}
				execFileSync(process.execPath, ['--input-type=module', '-e', `
					import assert from 'node:assert/strict';
					import * as adder from './Adder.js';
					import * as multiplier from './Multiplier.js';
					const payload = { left: 3, right: 4 };
					assert.equal(adder.createAdder().dispatch(adder.createAction('Calculate', payload)).context.result, 7);
					assert.equal(multiplier.createMultiplier().dispatch(multiplier.createAction('Calculate', payload)).context.result, 12);
					assert.equal(adder.functionDictionary.has('mult'), false);
					assert.equal(multiplier.functionDictionary.has('add'), false);
				`], { cwd: dir });
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);
});
