import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEventBusOrder } from '@yantrix/core';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { generateGuideDiagrams, runGuideConsumer } from './fixtures/guideDiagrams';

describe('library checkout across an application restart', () => {
	let directory: string;
	let verifyRestart: (order: TEventBusOrder) => Promise<void>;

	beforeAll(async () => {
		directory = fs.mkdtempSync(fileURLToPath(new URL('./library-restart-', import.meta.url)));
		await generateGuideDiagrams(directory, 'examples/1100_library_checkout.md', ['Catalog', 'LoanDesk']);
		const consumer = path.join(directory, 'applicationRestart.ts');
		const fixture = 'fixtures/applicationRestart.ts.fixture';
		fs.copyFileSync(new URL(fixture, import.meta.url), consumer);
		({ verifyRestart } = await runGuideConsumer(consumer, fixture));
	}, 30000);

	afterAll(() => {
		fs.rmSync(directory, { recursive: true, force: true });
	});

	it.each(['fifo', 'lifo'] as const)(
		'delivers the cascade, persists the projection and restores it in %s order',
		order => verifyRestart(order),
	);
});
