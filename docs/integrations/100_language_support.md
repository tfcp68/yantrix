---
title: Language Support
---

# Language support

TypeScript is the reference implementation. The JavaScript and TypeScript class dialects generate machines for the Yantrix application runtime. The pure JS/TS dialects and Python generate standalone machines. Java is an experimental learning target. Go is planned for 1.0.

## Current support

A check marks an implemented capability. A dash means the target does not provide it.

| Feature | JS | TS | PureJS | PureTS | Python | Java (experimental) |
| --- | --- | --- | --- | --- | --- | --- |
| State and action dictionaries, transition table | ✓ | ✓ | ✓ | ✓ | ✓ | Source only |
| Runnable FSM from a diagram, including `+Init` and `+ByPass` | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Context reducers and action payloads | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Expressions, built-ins and `define/` functions | ✓ | ✓ | ✓ | ✓ | Partial built-ins | — |
| User function injection | JS/TS | JS/TS | JS/TS | JS/TS | Python | — |
| Forks and predicates | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Event emission and subscription | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Event bus factory with FIFO or LIFO delivery | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Standalone `create<ClassName>EventAdapter()` factory | ✓ | ✓ | ✓ | ✓ | — | — |
| Epoch, cycle, pause, resume and disable | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Named state/action ID types and TypeScript declarations | — | ✓ | — | ✓ | — | — |
| Generated FSM runs without third-party runtime packages | — | — | ✓ | ✓ | ✓ | — |
| `generateStorageBindings()` output target | ✓ | ✓ | — | — | ✓ | — |
| Shared model store and effect scheduler | ✓ | ✓ | — | — | ✓ | — |
| Slices connected to a shared application event bus and effect batch | ✓ | ✓ | — | — | — | — |
| Diagram `effect/` declarations, generated Effect Matrix and Slice factories | ✓ | ✓ | — | — | — | — |

The class dialects import `@yantrix/core`. PureJS and PureTS include the built-ins they need. The default multi-file layout pairs `<ClassName>.js` with `<ClassName>.runtime.js`, so machines with distinct filenames can share an output directory. PureTS also emits TypeScript declarations. Python's generated FSM uses the standard library and provides an event adapter on machines with event declarations. [Pure API](160_pureAPI.html) · [Python API](170_pythonAPI.html)

Python has its own built-in function registry. Functions available in the four JS/TS dialects, including `first`, `last`, `isZero`, `weightedRandom` and `merge`, are still pending in Python. [Built-in function parity #76](https://github.com/tfcp68/yantrix/issues/76)

Python applications can register hand-written matrices with `EffectScheduler` and call `flush()` to apply a batch to a shared `ModelStore`. They can also call `load()` and `save()` on generated synchronous storage bindings and schedule their own writes. Connecting slices to one event bus and generating matrices and slice factories from diagrams are separate roadmap items. [Python store and scheduler](170_pythonAPI.html#shared-data-model-and-effects) · [Slice integration #101](https://github.com/tfcp68/yantrix/issues/101) · [Code generation #103](https://github.com/tfcp68/yantrix/issues/103)

### Reproduce the support checks

From the repository root, build the packages and run the shared fixtures with a Python interpreter on the path.

```bash
pnpm build:yantrix
pnpm --filter @yantrix/codegen-tests exec vitest run src/bypassEvents.test.ts src/applicationRestart.test.ts src/effects.test.ts src/pythonEffects.test.ts
```

The bypass fixture runs the same diagram and queued actions in JS, TS, both pure dialects and a Python interpreter. It checks the visited states, reduced context, event metadata and FIFO/LIFO delivery order. The restart fixture exercises two TypeScript machines with a shared model and persistence. The effects suite also checks which targets reject `effect/`. [Bypass trace](https://github.com/tfcp68/yantrix/blob/main/packages/codegen-tests/src/bypassEvents.test.ts) · [Application restart](https://github.com/tfcp68/yantrix/blob/main/packages/codegen-tests/src/applicationRestart.test.ts) · [Effect support](https://github.com/tfcp68/yantrix/blob/main/packages/codegen-tests/src/effects.test.ts)

Built-in function coverage and collection behavior still vary across dialects. [Built-in compatibility #76](https://github.com/tfcp68/yantrix/issues/76)

### Experimental Java output

`--language java` emits Java source for inspecting state/action dictionaries and the transition table. The class starts at Mermaid's `[*]` marker, passes context through transitions, and ignores reducer, payload, `+Init`, and `+ByPass` semantics in state notes. It has no generated event bus.

Even a small class fails to compile. It calls a missing no-argument context constructor and a missing `TAutomataStateContext.of(...)` factory. Larger dictionaries and per-state transition maps can also exceed the ten-entry limit of `Map.of(...)`. The generator has no Java formatter or compilation test. [Java generator limitations #75](https://github.com/tfcp68/yantrix/issues/75)

## 1.0 roadmap

| Target | Status and acceptance |
| --- | --- |
| Go | Planned production target. The goal is full support against the TypeScript reference. Go becomes a supported target as its features pass compatibility tests. There is currently no Go generator or CLI option. |
| Java | Learning project outside the 1.0 release criteria. The proposed scope is a standalone FSM up to the PureJS feature set. |
| Diagram type contracts | Planned declarations for the shapes of Context, Action Payloads, and Event Meta. Both the syntax and where checks run remain open. |

Generated TypeScript already distinguishes registered event keys and describes emitted metadata fields with `unknown` values. The planned contracts supply the field value types for each key. A related proposal lets a handwritten Effect Matrix use event names to infer handler metadata and resolves those names to runtime IDs at registration. [Language roadmap #15](https://github.com/tfcp68/yantrix/issues/15) · [Contract-derived Event Meta #107](https://github.com/tfcp68/yantrix/issues/107) · [Name-keyed Effect Matrices #108](https://github.com/tfcp68/yantrix/issues/108)

## Type mapping

| Yantrix value | JS / TS | Python |
| --- | --- | --- |
| String | `string` | `str` |
| Number | `number` | `int` or `float`, depending on the expression |
| List | `Array` | `list` |
| Object | plain object | `dict` |
