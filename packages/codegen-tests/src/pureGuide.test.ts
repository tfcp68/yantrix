import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtInFunctions } from '@yantrix/core';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { visit } from 'unist-util-visit';
import { afterEach, beforeEach, it } from 'vitest';
import { checkConsumerTypes } from './fixtures/guideDiagrams';

const guide = fs.readFileSync(new URL('../../../docs/integrations/160_pureAPI.md', import.meta.url), 'utf8');
const snippets = new Map<string, string>();
visit(fromMarkdown(guide), 'code', ({ lang, meta, value }) => {
	const name = lang === 'mermaid' ? 'TrafficLight.mermaid' : meta?.match(/^\[(.+)\]$/)?.[1];
	if (!name) throw new Error('Give every Pure API guide example a filename');
	snippets.set(name, value);
});
function snippet(name: string) {
	const source = snippets.get(name);
	if (!source) throw new Error(`Missing ${name} in the Pure API guide`);
	return source;
}

const fixtures = fileURLToPath(new URL('./fixtures/generated/', import.meta.url));
let directory: string;
beforeEach(() => {
	fs.mkdirSync(fixtures, { recursive: true });
	directory = fs.mkdtempSync(path.join(fixtures, 'pure-guide-'));
	fs.writeFileSync(path.join(directory, 'generate.mjs'), snippet('generate.mjs'));
	fs.writeFileSync(path.join(directory, 'TrafficLight.mermaid'), snippet('TrafficLight.mermaid'));
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

it.each(['pure-javascript', 'pure-typescript'])('runs the Pure API guide against %s', (dialect) => {
	execFileSync(process.execPath, ['generate.mjs', dialect], { cwd: directory });
	const standalone = path.join(directory, 'standalone');
	fs.mkdirSync(standalone);
	fs.renameSync(path.join(directory, 'standalone.js'), path.join(standalone, 'TrafficLight.js'));

	const jsExamples = [...snippets.keys()].filter(name => name.endsWith('.js') && name !== 'custom.js');
	for (const name of jsExamples) {
		for (const cwd of [standalone, directory]) fs.writeFileSync(path.join(cwd, name), snippet(name));
	}
	const splitExamples = [...jsExamples];
	if (dialect === 'pure-typescript') {
		// Compile the JS examples as TypeScript too, including callback inference from the generated declarations.
		const tsExamples = [...snippets.keys()].filter(name => name.endsWith('.ts'));
		const entries = [...jsExamples, ...tsExamples].map((name) => {
			const entry = path.join(directory, name.replace(/\.js$/, '.ts'));
			fs.writeFileSync(entry, snippet(name));
			return entry;
		});
		checkConsumerTypes(entries, 'Pure API guide', { emit: true, libCheck: true });
		splitExamples.push(...tsExamples.map(name => name.replace(/\.ts$/, '.js')));
	}
	for (const [cwd, examples] of [[standalone, jsExamples], [directory, splitExamples]] as const) {
		execFileSync(process.execPath, ['--input-type=module', '--eval', `
			${examples.map(name => `import './${name}';`).join('\n')}
			import assert from 'node:assert/strict';
			import { functionDictionary } from './TrafficLight.js';
			assert.equal(functionDictionary.has('inc'), true);
			assert.equal(functionDictionary.has('add'), true);
			assert.equal(functionDictionary.has('mult'), false);
		`], { cwd });
	}
}, 30000);

it.each(['pure-javascript', 'pure-typescript'])('resolves the documented function module in %s', (dialect) => {
	const diagram = snippet('TrafficLight.mermaid').replace(/(note right of Green\n)[\s\S]*?end note/, `$1${snippet('green-note')}\nend note`);
	fs.writeFileSync(path.join(directory, 'TrafficLight.mermaid'), diagram);
	fs.writeFileSync(path.join(directory, 'custom.js'), snippet('custom.js'));
	execFileSync(process.execPath, ['generate.mjs', dialect, './custom.js'], { cwd: directory });
	execFileSync(process.execPath, ['--input-type=module', '--eval', `
		import assert from 'node:assert/strict';
		import * as standalone from './standalone.js';
		import * as split from './TrafficLight.js';
		import { builtInFunctions } from './TrafficLight.runtime.js';
		assert.deepEqual(Object.keys(builtInFunctions).sort(), ${JSON.stringify(Object.keys(builtInFunctions).sort())});
		for (const { createTrafficLight, createAction, functionDictionary } of [standalone, split]) {
			assert.equal(functionDictionary.call('double', 3), 6);
			assert.equal(functionDictionary.call('mult', 3, 5), 15);
			const light = createTrafficLight();
			assert.equal(light.dispatch(createAction('Switch', {})).context.visits, 2);
		}
	`], { cwd: directory });
}, 30000);
