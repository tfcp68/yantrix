---
title: Integrations
---

# Integrations

TypeScript is the reference target. JavaScript and TypeScript offer class-based machines for the application runtime and pure dialects for standalone machines. Python generates standalone machines. Java emits experimental source for learning. See the [language support matrix and 1.0 roadmap](100_language_support.html).

- [Class-based JavaScript and TypeScript API](150_JSAPI.html)
- [Pure JavaScript and TypeScript API](160_pureAPI.html)
- [Python API](170_pythonAPI.html)

## Tooling

| Tool | Description |
| ---- | ----------- |
| [CLI](050_cli.html) | Command-line code generation via `yantrix codegen` |

## Runtime

| Guide | Description |
| ---- | ----------- |
| [Core Runtime API](180_core_runtime.html) | `Data Model`, `Effects`, `Slices`, persistence and lifecycle |
| [Core Runtime Migration Guide](190_core_migration.html) | Migrating `FSM`-only applications to the MVP runtime |

## Library integrations

The bundle version comes with out-of-box integrations with popular libraries:

| Library                 | Language(s)            | Readiness | Features                                                 |
| ----------------------- | ---------------------- | --------- | -------------------------------------------------------- |
| [Redux](200_redux.html) | Typescript, Javascript | ★⚝⚝⚝⚝     | <ul><li>FSM</li><li>Reducers</li><li>Functions</li></ul> |
| Zustand                 | Javascript             | ⚝⚝⚝⚝⚝     |                                                          |
| MobX                    | Javascript             | ⚝⚝⚝⚝⚝     |                                                          |
| AsyncIO                 | Python                 | ⚝⚝⚝⚝⚝     |                                                          |
