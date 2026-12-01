import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { group } from '@clack/prompts';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { interactive } from '../src/commands/codegen/interactive';

vi.mock(import('@clack/prompts'), async importOriginal => ({
	...await importOriginal(),
	group: vi.fn(),
}));

const cli = fileURLToPath(new URL('../bin/index.js', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'yantrix-cli-headers-'));
const diagram = 'stateDiagram-v2\n[*] --> Ready: Reset';
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function expectNoSuppressionHeader(output: string) {
	const source = readFileSync(output, 'utf8');
	expect(source.trim()).not.toBe('');
	expect(source).not.toContain('/* eslint-disable */');
	expect(source).not.toContain('// @ts-nocheck');
}

describe.each([
	['javascript', 'js'],
	['TypeScript', 'ts'],
	['pure-javascript', 'js'],
	['pure-typescript', 'js'],
	['python', 'py'],
	['java', 'java'],
] as const)('%s output', (language, extension) => {
	it('writes source without a suppression header in flag mode', () => {
		const output = join(directory, `${language}.${extension}`);
		const result = spawnSync(process.execPath, [
			cli,
			'codegen',
			'--eval',
			diagram,
			'--language',
			language,
			'--outfile',
			output,
		], { encoding: 'utf8' });
		expect(result.status, result.stderr + result.stdout).toBe(0);
		expectNoSuppressionHeader(output);
	});

	it('writes source without a suppression header in interactive mode', async () => {
		const output = join(directory, `${language}-interactive.${extension}`);
		vi.mocked(group).mockResolvedValueOnce({
			diagram,
			language: language.toLowerCase(),
			outfile: output,
			className: 'GeneratedAutomata',
			constants: '{}',
		});
		await interactive();
		expectNoSuppressionHeader(output);
	});
});
