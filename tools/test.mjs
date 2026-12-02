import { execFileSync, spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { clearPackageReports, collectTestReports } from './test-reports.mjs';

const args = process.argv.slice(2);
const filters = [];
const affected = args[0] === '--affected';
if (affected) {
	args.shift();
	const base = 'origin/main';
	const changed = (...paths) => [
		execFileSync('git', ['diff', '--name-only', '--merge-base', base, '--', ...paths]),
		execFileSync('git', ['ls-files', '--others', '--exclude-standard', '--', ...paths]),
	].some(output => output.length);

	if (!changed('vitest.config.ts')) {
		filters.push(`--filter=...[${base}]`);
		// Codegen tests compile Markdown outside their workspace.
		if (changed(':(glob)docs/**/*.md'))
			filters.push('--filter=@yantrix/codegen-tests');
	}
}

// Some codegen tests skip when their Python interpreter isn't installed.
const versions = {};
for (const command of new Set(['python', 'py', 'python3', process.env.PYTHON].filter(Boolean))) {
	const { status, stdout, stderr } = spawnSync(command, ['--version'], { encoding: 'utf8' });
	versions[command] = status === 0 ? (stdout || stderr).trim() : null;
}

const turbo = fileURLToPath(import.meta.resolve('turbo'));
const command = [turbo, 'run', 'test', ...filters, '--concurrency=4', '--log-order=grouped', ...args];
const env = {
	...process.env,
	YANTRIX_TEST_RUNTIME: `${process.platform}-${process.arch}-${process.version}`,
	YANTRIX_TEST_PYTHON_VERSIONS: JSON.stringify(versions),
};
const dryRun = args.some(arg => /^--(?:dry(?:-run)?|graph)(?:=|$)/.test(arg));
const filtered = affected || args.some(arg => arg.startsWith('--filter') || arg === '-F');
let directories;
if (!dryRun) {
	if (filtered) {
		const plan = execFileSync(process.execPath, [...command, '--dry=json'], { env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
		directories = JSON.parse(plan).tasks.filter(task => task.task === 'test' && task.command !== '<NONEXISTENT>').map(task => task.directory);
	}
	// A package with no tests may produce no report. Collect only files written or restored by this run.
	clearPackageReports(directories);
}
const result = spawnSync(process.execPath, command, { stdio: 'inherit', env });
if (result.error)
	throw result.error;
process.exitCode = result.status ?? 1;
if (!dryRun) {
	collectTestReports(directories, { prune: !filtered && result.status === 0 });
	if (result.status === 0 && !filtered) {
		const summary = fileURLToPath(new URL('./test-summary.mjs', import.meta.url));
		const printed = spawnSync(process.execPath, [summary, '--collected'], { stdio: 'inherit' });
		if (printed.error)
			throw printed.error;
		process.exitCode = printed.status ?? 1;
	}
}
