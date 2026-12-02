import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import process from 'node:process';

const repo = new URL('../../', import.meta.url);
const dist = new URL('../.vitepress/dist/', import.meta.url);
const liveSite = process.argv[2];
const site = new URL(liveSite ?? 'https://tfcp68.github.io/yantrix/');
if (!site.pathname.endsWith('/'))
	site.pathname += '/';

const { version } = JSON.parse(await readFile(new URL('package.json', repo), 'utf8'));
const automata = JSON.parse(await readFile(new URL('packages/automata/package.json', repo), 'utf8'));
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
const revisionUrl = new URL(`https://github.com/tfcp68/yantrix/tree/${revision}`);

async function readPage(url) {
	assert.equal(url.origin, site.origin);
	assert.ok(url.pathname.startsWith(site.pathname), `Page outside the documentation site: ${url}`);
	if (!liveSite)
		return readFile(new URL(url.pathname.slice(site.pathname.length), dist), 'utf8');
	const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
	assert.ok(response.ok, `${url}: HTTP ${response.status}`);
	return response.text();
}

// The nav label and TypeDoc breadcrumbs can contain inline markup.
function findLink(html, from, expected, label) {
	for (const [, href, contents] of html.matchAll(/<a\b[^>]*?\shref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
		const target = new URL(href, from);
		if (target.href === expected.href && contents.replace(/<[^>]*>/g, '').trim() === label)
			return target;
	}
	throw new Error(`Missing link "${label}" to ${expected} on ${from}`);
}

async function verifyRevision(url) {
	const html = await readPage(url);
	findLink(html, url, revisionUrl, `v${version} (${revision.slice(0, 7)})`);
	return html;
}

const guideUrl = new URL('integrations/150_JSAPI.html', site);
const guide = await verifyRevision(guideUrl);
const apiUrl = findLink(guide, guideUrl, new URL('API/automata/interfaces/IAutomata.html#dispatch', site), 'dispatch');
const api = await verifyRevision(apiUrl);
assert.ok(api.includes('id="dispatch"'), `Missing dispatch anchor on ${apiUrl}`);
findLink(api, apiUrl, new URL('API/automata/', site), `${automata.name} v${automata.version}`);

const languagesUrl = new URL('integrations/100_language_support.html', site);
const languages = await verifyRevision(languagesUrl);
const expectedReport = new URL('API/codegen-tests/test_cases/codegen-tests.html', site);
const reportUrl = findLink(languages, languagesUrl, expectedReport, 'code generator test results for this revision');
const report = await verifyRevision(reportUrl);
assert.match(report, /<td>Tests<\/td>\s*<td\b[^>]*>[1-9]\d*<\/td>/, 'Missing passing tests in the codegen report');

const reportSource = new URL(`https://github.com/tfcp68/yantrix/blob/${revision}/packages/codegen-tests/src/pureGuide.test.ts`);
findLink(report, reportUrl, reportSource, 'link');

if (!liveSite) {
	const entries = execFileSync('git', ['ls-files', 'examples/*/index.html'], { cwd: repo, encoding: 'utf8' }).trim().split('\n');
	for (const entry of entries)
		await access(new URL(entry, dist));
}

console.log(`Verified ${automata.name} v${automata.version}, the dispatch guide link and test report at ${revision}`);
