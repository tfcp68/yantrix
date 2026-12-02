import config from '@antfu/eslint-config';

const consoleAllowedMethods = [
	'warn',
	'dir',
	'time',
	'timeEnd',
	'timeLog',
	'trace',
	'assert',
	'clear',
	'count',
	'countReset',
	'group',
	'groupEnd',
	'table',
	'debug',
	'info',
	'dirxml',
	'error',
	'groupCollapsed',
	'Console',
	'profile',
	'profileEnd',
	'timeStamp',
	'context',
];

export default config(
	{
		type: 'lib',
		componentExts: ['ts.fixture'],
		stylistic: {
			indent: 'tab',
			jsx: true,
			quotes: 'single',
			semi: true,
		},
		gitignore: true,
		markdown: true,
		jsonc: true,
		test: true,
		yaml: true,
		vue: true,
		ignores: [
			'**/test_reports/**',
			'**/*_generated.*',
			'examples/*/src/generated/**',
			'packages/yantrix-parser/src/generated/*',
			'packages/codegen-tests/src/fixtures/generated/**',
			'packages/codegen-tests/src/{docs-diagrams-*,library-restart-*,mvp-example-*}/**',
		],
		typescript: {
			overrides: {
				'ts/consistent-type-imports': ['error', { prefer: 'no-type-imports' }],
				'ts/explicit-function-return-type': 'off',
				'ts/consistent-type-definitions': 'off',
				'ts/naming-convention': [
					'error',
					{
						selector: 'typeLike',
						format: ['PascalCase'],
					},
					{
						selector: 'typeAlias',
						format: ['PascalCase'],
						custom: {
							regex: '^T\\w{3,}$',
							match: true,
						},
					},
					{
						selector: 'interface',
						format: ['PascalCase'],
						custom: {
							regex: '^I\\w{3,}$',
							match: true,
						},
					},
					{
						selector: 'typeParameter',
						format: ['PascalCase'],
						custom: {
							regex: '^\\w+',
							match: true,
						},
					},
				],
			},
		},
	},
	{
		files: ['packages/{automata,core,storage}/{src,__tests__}/**/*.{ts,tsx}'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
		rules: {
			'ts/no-floating-promises': 'error',
			'ts/no-misused-promises': 'error',
		},
	},
	{
		// Consumer fixtures compile with verbatimModuleSyntax.
		files: ['**/*.ts.fixture'],
		rules: {
			'ts/consistent-type-imports': ['error', { prefer: 'type-imports', fixStyle: 'inline-type-imports' }],
		},
	},
	{
		files: ['**/*.{ts,tsx,js,jsx,ts.fixture}'],
		rules: {
			'eslint-comments/no-unlimited-disable': 'off',
			'unicorn/consistent-function-scoping': 'off',
			'style/newline-per-chained-call': 'warn',
			'node/prefer-global/process': 'off',
			'antfu/top-level-function': 'off',
			'jsdoc/check-param-names': 'off',
			'antfu/if-newline': 'off',
			'style/brace-style': ['error', '1tbs', {
				allowSingleLine: true,
			}],
			'no-console': ['warn', {
				allow: consoleAllowedMethods,
			}],
			'style/max-len': ['warn', {
				code: 120,
				ignoreTrailingComments: true,
				ignoreTemplateLiterals: true,
				ignoreRegExpLiterals: true,
				ignoreComments: true,
				ignoreStrings: true,
				ignoreUrls: true,
				tabWidth: 4,
			}],
		},
	},
);
