import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { group } from '@clack/prompts';
import ts from 'typescript';
import { expect, it, vi } from 'vitest';
import { codegen } from '../src/commands/codegen/codegen';

vi.mock(import('@clack/prompts'), async importOriginal => ({
	...await importOriginal(),
	group: vi.fn(),
}));

const cli = fileURLToPath(new URL('../bin/index.js', import.meta.url));
const diagram = `stateDiagram-v2
[*] --> Ready: Reset
Ready --> Done: Finish
note right of Ready
+Init
end note`;

it.each([
	['flags', 'custom.js', 'custom.d.ts'],
	['interactive', 'custom.mjs', 'custom.d.mts'],
])('type-checks and runs standalone PureTS output from %s', async (mode, filename, declaration) => {
	const directory = mkdtempSync(join(tmpdir(), 'yantrix-cli-pure-ts-'));
	try {
		const outfile = join(directory, filename);
		if (mode === 'flags') {
			execFileSync(process.execPath, [cli, 'codegen', '--eval', diagram, '--language', 'pure-typescript', '--className', 'SomeFSM', '--outfile', outfile]);
		} else {
			vi.mocked(group).mockResolvedValueOnce({ diagram, language: 'pure-typescript', className: 'SomeFSM', outfile });
			await codegen({ $0: 'yantrix', _: ['codegen'], interactive: true });
		}
		expect(readdirSync(directory).sort()).toEqual([declaration, filename]);

		writeFileSync(join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
		const consumer = join(directory, 'consumer.ts');
		writeFileSync(consumer, `
import { createAction, createSomeFSM, statesDictionary, type TSomeFSMInstance } from './${filename}';
const machine: TSomeFSMInstance = createSomeFSM();
const result = machine.dispatch(createAction('Finish', {}));
if (result.state !== statesDictionary.Done) throw new Error('Expected the Done state');
`);
		const program = ts.createProgram([consumer], {
			module: ts.ModuleKind.NodeNext,
			target: ts.ScriptTarget.ES2022,
			strict: true,
			types: [],
			verbatimModuleSyntax: true,
			noEmitOnError: true,
		});
		const diagnostics = ts.getPreEmitDiagnostics(program);
		expect(diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual([]);
		program.emit();
		execFileSync(process.execPath, [join(directory, 'consumer.js')]);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}, 30000);

it('preserves the previous declaration if the JavaScript destination is a directory', () => {
	const directory = mkdtempSync(join(tmpdir(), 'yantrix-cli-pure-ts-'));
	try {
		const declaration = join(directory, 'custom.d.ts');
		const source = join(directory, 'custom.js');
		writeFileSync(declaration, 'previous declaration');
		mkdirSync(source);
		const result = spawnSync(process.execPath, [cli, 'codegen', '--eval', diagram, '--language', 'pure-typescript', '--outfile', source], { encoding: 'utf8' });
		expect(result.status).toBe(1);
		expect(result.stdout + result.stderr).toContain('Output path is a directory');
		expect(readFileSync(declaration, 'utf8')).toBe('previous declaration');
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

it.each(['custom.cjs', 'Automata.ts'])('rejects the PureTS outfile %s before writing', (filename) => {
	const directory = mkdtempSync(join(tmpdir(), 'yantrix-cli-pure-ts-'));
	try {
		const outfile = join(directory, filename);
		const args = [cli, 'codegen', '--eval', diagram, '--language', 'pure-typescript', '--outfile', outfile];
		const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
		expect(result.status).toBe(1);
		expect(result.stdout + result.stderr).toContain('Use a .js or .mjs outfile.');
		expect(readdirSync(directory)).toEqual([]);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
