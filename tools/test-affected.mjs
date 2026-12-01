import { execFileSync, spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const base = 'origin/main';
const filters = [`--filter=...[${base}]`];

// Turbo selects packages by location. The Markdown read by codegen-tests lives outside its package.
const docs = ':(glob)docs/**/*.md';
const changedDocs = execFileSync('git', ['diff', '--name-only', '--merge-base', base, '--', docs]);
const newDocs = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', docs]);
if (changedDocs.length || newDocs.length)
	filters.push('--filter=@yantrix/codegen-tests');

const turbo = fileURLToPath(import.meta.resolve('turbo'));
const result = spawnSync(process.execPath, [
	turbo,
	'run',
	'test',
	...filters,
	'--concurrency=4',
	'--log-order=grouped',
	...process.argv.slice(2),
], { stdio: 'inherit' });
if (result.error)
	throw result.error;
process.exitCode = result.status ?? 1;
