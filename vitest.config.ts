import process from 'node:process';
import { VitestMarkdownReporter } from 'vitest-markdown-reporter';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		reporters: [
			'dot',
			new VitestMarkdownReporter({ title: 'Test Cases', permalinkBaseUrl: '../' }),
		],
		slowTestThreshold: 10000,
		exclude: ['**/node_modules', '**/dist', '.idea', '.git', '.cache'],
		passWithNoTests: true,
		coverage: {
			enabled: process.env.YANTRIX_COVERAGE !== '0',
			reportOnFailure: true,
			all: true,
			clean: true,
			reportsDirectory: './coverage',
			provider: 'istanbul',
			reporter: ['json-summary', 'json', 'html-spa'],
			exclude: [
				'vitepress',
				'*/fixtures',
				'/*.{interface,type,d}.ts',
				'/{interfaces,types}/*.ts',
				'/index.{js,ts}',
				'**/exports/*.{js,ts}',
				'**/dist/templates/**',
			],
		},
	},
});
