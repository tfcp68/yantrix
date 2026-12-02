---
title: Contributing
---

# Contributing

If you wish to contribute to the `yantrix` codebase or documentation, feel free to fork the repository and submit a pull request. We use [Turborepo](https://turbo.build/repo/docs) and [PNPM](https://pnpm.io) to manage the monorepository, therefore, for completeness of perception, we recommend that you familiarize yourself with the official documentation of each of them.

## ⌨️ Prerequisites

Before you start working with the repository, make sure that you have the following tools <ins>globally</ins> installed:

- [Git](https://git-scm.com/)
- [NodeJS](https://nodejs.org/) (version `20.x.x` or later)
- [PNPM](https://pnpm.io/) (version `9.x.x` or later)

## 🚀 Quick Start

When working with the repository, do the following steps:

1. Fork and clone the repository (make sure you're on the `main` branch).
2. Run `pnpm install --frozen-lockfile`.
3. Run `pnpm build` to build local packages.
4. Сode whatever your heart desires.
5. Run `pnpm run test` to make sure you haven't messed up.
6. Push your local changes to your remote repository.
7. [Submit a pull request](https://github.com/tfcp68/yantrix/compare/tfcp68:yantrix:main...tfcp68:yantrix:main) (make sure you follow the [conventional commit format](02_git_commit_naming_convention.html)).
8. Voilà, you're in business.

For advanced repository management, you can read [this](01_advanced_managment.html) article.

## Documentation terminology

Use inline backticks for every Yantrix ontology term in prose, headings, tables, and link text. Follow the spelling and capitalization in the [Architecture guide](../concepts/100_architecture.html).

## Publishing the API reference

GitHub Pages publishes a tested snapshot of `main`. The version in the navigation comes from the workspace manifest. Select it to open the exact commit used to build the guides and TypeDoc reference. npm publication has its own release workflow.

On pull requests targeting `main`, CI builds and tests the merge revision. The docs job uses the test job’s reports, compiled examples and package build cache to produce the verified `github-pages` preview artifact. The same check runs for package-only changes. After a successful deployment from `main`, the workflow opens the published guide and follows its link to the generated API member.

Turbo caches each package’s tests and Markdown report. A root `pnpm test` collects the reports under `test_reports/`, including reports restored from cache. Local tests collect coverage by default. Set `YANTRIX_COVERAGE=0` to run with the CI settings.

## Common Operations

| Command                                        | What it does                                            |
| ---------------------------------------------- | ------------------------------------------------------- |
| `pnpm build`                                   | Full monorepo build (all 4 steps) + build summary table |
| `pnpm test`                                    | Run all tests + print test summary table                |
| `pnpm run build:yantrix`                       | Build only `@yantrix/*` packages                        |
| `pnpm run build:rest`                          | Build non-`@yantrix` packages                           |
| `pnpm run build:affected`                      | Build packages changed vs `origin/main`                 |
| `pnpm run test:affected`                       | Test packages changed vs `origin/main`                  |
| `pnpm turbo run build --filter=@yantrix/<pkg>` | Build a single package                                  |
| `pnpm turbo run test --filter=@yantrix/<pkg>`  | Test a single package                                   |
| `cd packages/<pkg> && pnpm build`              | Build a single package (shorter form)                   |
| `cd packages/<pkg> && pnpm test`               | Test a single package (shorter form)                    |
| `pnpm run summary:build`                       | Print build stats table without rebuilding              |
| `pnpm run summary:test`                        | Print test results without re-running tests             |
| `pnpm run lint`                                | Lint the entire monorepo                                |
| `pnpm run format`                              | Auto-fix lint issues                                    |
| `pnpm clean`                                   | Remove all `dist/`, `coverage/`, generated outputs      |

If you use Claude Code as your AI assistant, optional slash commands for common tasks
(safe commits, changelog generation) are documented [here](03_claude_commands.html).

## Adding a New Dialect

To add a new target language (dialect) to codegen, follow the step-by-step guide in
[Adding a Dialect](04_adding_dialect.html).

## Testing the Code Generator

For an explanation of the two-layer test model, utilities, naming conventions, and
worked examples for all dialects (including Python subprocess tests), see
[Testing the Code Generator](05_testing_codegen.html).

## Patching Codegen Dialects

When fixing TypeScript errors in generated files, read
[Patching Codegen Dialects](06_patching_codegen_dialects.html) first. It covers the `hasTypes`
pipeline, the expression serializer chain, strict-mode suppression patterns, turbo cache
cascade behavior, and the rule against patching core libraries to fix generated output.

## Codegen Internals

For architecture diagrams and dialect-specific implementation references, see:

- [Codegen Architecture Overview](07_codegen_overview.html) - Dialect comparison and the full code generation pipeline
- [JS / TS Dialect Template Reference](08_codegen_js_ts.html) - Template hierarchy, `it` object schema, include order, and reducer compilation
- [PureJS / PureTS Dialect Template Reference](09_codegen_pure.html) - Self-contained factory output: template steps, module-level exports, and instance shape
- [Python Dialect Template Reference](10_codegen_python.html) - `it.python` object, template steps, module-level exports, and instance shape
