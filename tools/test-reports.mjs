import { execFileSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = join(root, 'test_reports');
function packageReports(directories = ['packages/*', 'examples/*', 'comparison/*/*']) {
	return globSync(directories.map(dir => `${dir}/test_reports/*.md`), { cwd: root });
}

export function clearPackageReports(directories) {
	for (const report of packageReports(directories))
		rmSync(join(root, report));
}

export function collectTestReports(directories, { prune = false } = {}) {
	const files = packageReports(directories);
	if (!files.length && !prune)
		return;
	const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
	const { repository } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
	const repoUrl = process.env.GITHUB_REPOSITORY
		? `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${process.env.GITHUB_REPOSITORY}`
		: repository.url.replace(/\.git$/, '');
	const reports = new Map();
	for (const report of files) {
		const workspace = dirname(dirname(report));
		if (!existsSync(join(root, workspace, 'package.json')))
			continue;
		const name = basename(report);
		if (reports.has(name))
			throw new Error(`Multiple workspaces produce ${name}`);

		// The cached Markdown links to sources relative to its package's test_reports directory.
		const markdown = readFileSync(join(root, report), 'utf8');
		reports.set(name, markdown.replace(/\[\[link\]\(\.\.\/([^\n]*?)\)\]/g, (_, file) => {
			const source = join(workspace, file).split(sep).join('/');
			return `[[link](${repoUrl}/blob/${revision}/${source})]`;
		}));
	}
	mkdirSync(destination, { recursive: true });
	if (prune) {
		for (const file of globSync('*.md', { cwd: destination })) {
			if (!reports.has(file))
				rmSync(join(destination, file));
		}
	}
	for (const [file, markdown] of reports)
		writeFileSync(join(destination, file), markdown);
}
