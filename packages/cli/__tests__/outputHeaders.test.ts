import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';

const cli = fileURLToPath(new URL('../bin/index.js', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'yantrix-cli-headers-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

it.each([
	['javascript', 'js', true],
	['TypeScript', 'ts', true],
	['pure-javascript', 'js', true],
	['pure-typescript', 'js', true],
	['python', 'py', false],
	['java', 'java', false],
] as const)('writes the expected file header for %s', (language, extension, hasHeader) => {
	const output = join(directory, `${language}.${extension}`);
	const result = spawnSync(process.execPath, [
		cli,
		'codegen',
		'--eval',
		'stateDiagram-v2\n[*] --> Ready: Reset',
		'--language',
		language,
		'--outfile',
		output,
	], { encoding: 'utf8' });
	expect(result.status, result.stderr + result.stdout).toBe(0);
	const source = readFileSync(output, 'utf8');
	if (hasHeader) {
		expect(source).toMatch(/^\/\* eslint-disable \*\/\n\/\/ @ts-nocheck\n\n/);
	} else {
		expect(source).not.toContain('/* eslint-disable */');
		expect(source).not.toContain('// @ts-nocheck');
	}
});
