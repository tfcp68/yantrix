# Changelog

## Table of Contents

- [v0.7.0](#v070)
  - [Breaking changes](#breaking-changes-in-070)
- [v0.6.0](#v060)
  - [Breaking changes](#breaking-changes-in-060)
- [v0.5.1](#v051)
  - [Other Changes](#other-changes-11)
- [v0.5.0](#v050)
  - [New Features](#new-features-8)
  - [Other Changes](#other-changes-10)
- [v0.4.7](#v047)
  - [Other Changes](#other-changes-9)
- [v0.4.6](#v046)
  - [Other Changes](#other-changes-8)
- [v0.4.5](#v045)
  - [New Features](#new-features-7)
  - [Other Changes](#other-changes-7)
- [v0.4.4](#v044)
  - [New Features](#new-features-6)
  - [Other Changes](#other-changes-6)
- [v0.4.3](#v043)
  - [Other Changes](#other-changes-5)
- [v0.4.2](#v042)
  - [Breaking Changes](#breaking-changes-4)
  - [New Features](#new-features-4)
- [v0.4.1](#v041)
  - [Other Changes](#other-changes-4)
- [v0.4.0](#v040)
  - [Breaking Changes](#breaking-changes-3)
  - [New Features](#new-features-3)
  - [Other Changes](#other-changes-3)
- [v0.3.0](#v030)
  - [Breaking Changes](#breaking-changes-2)
  - [New Features](#new-features-2)
  - [Other Changes](#other-changes-2)
- [v0.2.1](#v021)
  - [New Features](#new-features-1)
  - [Fixes](#fixes-1)
- [v0.2.0](#v020)
  - [Breaking Changes](#breaking-changes-1)
  - [New Features](#new-features-0)
  - [Other Changes](#other-changes-0)
- [v0.1.0](#v010)
  - [Breaking Changes](#breaking-changes-0)
  - [New Features](#new-features)
  - [Other Changes](#other-changes)
- [v0.0.2](#v002)
- [v0.0.1](#v001)

---

## v0.7.0

### Breaking changes in 0.7.0

Updating the packages changes class JavaScript and TypeScript machines without regeneration:
`if` and `case` use the Binary rules, `merge` returns a new object, and `first`, `last`, `isZero`,
`random` and `weightedRandom` become built-ins. A machine generated earlier that declares a
`define/` or `inject/` function with one of these names throws when its module loads.
Rename the function and regenerate before updating. Pure JavaScript, pure TypeScript and
Python machines change only when regenerated.

Code that relied on `merge` mutating its first argument must use its return value.

`if`, `case` and fork guards now follow the [Binary rules](docs/syntax/120_values_and_constants.md#binary). Finite numbers at or above `0.5` select the true branch. Booleans retain their value, and null or a missing value selects the false branch. `NaN`, `+Infinity` and `-Infinity` raise a Binary argument error.
Previously JS/TS `if` used JavaScript truthiness, `case` required booleans and fork guards matched only `true`. Python `if` and fork guards used Python truthiness, and `case` treated only booleans as scalar conditions. Regenerate machines to update their guards. Where every nonzero number should match, use `not(isEqual($value, 0))`. For strings or collections use an explicit comparison or membership predicate.

Regenerating a diagram can change which branch a `Fork` takes when more than one condition matches. Conditions are
checked in diagram order with the default path last, as documented. Previously the parser ordered them alphabetically.

When a nested `Fork` matches no branch and has no default, the `Action` stops without a transition.
Previously evaluation fell through to later branches of the enclosing `Fork`. Conditions on a `Fork`
or guarded transition whose paths all lead to one `State` are now evaluated. Previously they were ignored.

Regenerated JavaScript and TypeScript classes use `className` as their static `id`. Applications that persist class IDs should migrate timestamp-suffixed keys to the configured class name. Use distinct class names for machines registered by class ID.

`@yantrix/core` and `@yantrix/cli` now require Node.js 22 or later, matching their runtime dependencies.

---

## v0.6.0

Python modules expose `ModelStore`, `EffectScheduler`, and `when_model` for batched, conditional effects.
Stores support opt-in snapshot freezing and JSON validation. Multi-file output shares these helpers through `_yantrix_effects.py`.

### Breaking changes in 0.6.0

Regenerating a diagram with `emit/` or a supported `effect/` on a `+ByPass` `State` now publishes those `Events`.
`+ByPass` starts the next transition automatically. Each entered `State` contributes its `Events` in entry order
using its own updated `Context`. The `FSM` publishes the batch after installing the final `State`.

Fixed a `ReferenceError` when calling FSM lifecycle functions in JavaScript and TypeScript `subscribe/` and `emit/` expressions.

Inside `emit/`, `_currentStateName()` and `_currentStateId()` now identify the emitting `State`, including during queue replay.
`_currentActionName()` and `_currentActionId()` identify the `Action` that entered it, and `_currentCycle()` reads the cycle when its `Reducer` ran.

Each `Action` can take up to 512 automatic `[-]` transitions. Exceeding the limit aborts the batch with an error naming the bypass `State`.

Standalone `FSMs` (pure JavaScript, pure TypeScript, Python) publish their own `Events` for each committed transition.
Remove code that forwards `handleTransition()` results to an `Event Bus`, or each `Event` is delivered twice.
`createEventBus` requires every factory with an `Event Adapter` or an emission hook to provide `onEmittedEvents(listener)`
(`on_emitted_events(listener)` in Python) that returns an unsubscribe function. Regenerate all `FSMs` that share an
`Event Bus` together.

The initial `Reducer` runs at construction with an empty payload. Give payload reads in it a default, for example
`$value = 0`.

When a reducer lists more target properties than source values, regeneration now preserves every unpaired target
in the new context. Each takes its incoming value, or `null` (`None` in Python) if absent. Consumers that test for
a missing key will now find that key present.

In pure JavaScript and pure TypeScript, `FSMs` loaded in one realm share `Event` IDs by name. When two names have the
same generated hash, the runtime ID depends on load order and can differ from the value in the generated file.

`destroy()` also disconnects the `FSM`'s emission listeners and clears its `Event Adapter`.

Python lifecycle functions such as `_currentCycle()` resolve against each `FSM` instance.

In pure JavaScript, pure TypeScript, and Python, a new `FSM` runs its initial `Reducer` once at cycle 1.
Construction publishes no `Events`.
`disable()` preserves queued `Actions` and `disable(true)` (`disable(True)` in Python) discards them.
Calling `resume()` while disabled preserves the queue. After `enable()`, the next `resume()` or unpaused dispatch replays it.

When an `FSM` is paused or disabled, `dispatch()` returns the installed `State` and `Context`.
Paused `Actions` run their `Reducers` on replay. An unpaused, disabled `FSM` discards new `Actions`.

`setAttr` and `unsetAttr` return a copy and leave their input unchanged. `unsetAttr` returns the updated object instead of `true`.

Regenerating a 0.5.x diagram changes how `[*]` transitions work. `States` without outgoing transitions now accept
global `Actions`, and a local transition replaces a global one for the same `Action` instead of producing an
unresolvable `Fork`.

A generated TypeScript `FSM` with no declared `Events` has the `Event` type `never` by default.
To supply a handwritten `Event Adapter`, pass it to the constructor, for example `new ClockAutomata(adapter)`, then call
`loop.registerAutomata(machine)`. TypeScript infers the `Event` IDs and `Event Meta` from that adapter.

Generated TypeScript `FSM` classes are generic. Use the class name as the instance type, for example
`TrafficLightAutomata`, instead of `InstanceType<typeof TrafficLightAutomata>`, which resolves its type parameters to
their constraints.

`IAutomataEventBus.dispatch` and `IAutomataSlice.dispatchEvent` check each `Event`'s `Event Meta` against that `Event`'s
key. With a typed `Event Meta` map, dispatching another `Event`'s metadata no longer compiles.

When a diagram both emits and subscribes to the same `Event`, every local emission must supply each `Event Meta` field
that a listener reads directly without a fallback. All codegen targets check this before generating output.

Install `@yantrix/providers` and import `IntervalTimerDataSource` and `createHTTPRequestAdapter` from it. In 0.5.5 both were available from `@yantrix/automata` and `@yantrix/core`.

```sh
npm install @yantrix/providers
```

```diff
-import type { THTTPRequestAdapterInput, THTTPRequestAdapterOutput } from '@yantrix/automata';
+import type { THTTPRequestAdapterInput, THTTPRequestAdapterOutput } from '@yantrix/providers';
-import { IntervalTimerDataSource, createHTTPRequestAdapter } from '@yantrix/core';
+import { IntervalTimerDataSource, createHTTPRequestAdapter } from '@yantrix/providers';
```

An HTTP route that sends a request must now return a `Request` or a `RequestInit` object with a `url`. Return `null` to skip the request.

```diff
-const getTime = (): RequestInit => ({ method: 'GET' });
+const getTime = () => ({ url: 'https://example.org/time', method: 'GET' });
```

`TModelPredicate` now takes the triggering `Event` and a read-only `Data Model` and returns a boolean. Existing curried predicates must be rewritten. In model helpers, un-inferred `Event Meta` now defaults to `unknown` (previously `any`).

The `@yantrix/automata` declarations require TypeScript >= 5.4 for the built-in `NoInfer` type.

```diff
 import type { TModelPredicate } from '@yantrix/automata';

 type Inventory = { stock: number };
-const hasStock: TModelPredicate<Inventory> = model => (...checks) => checks.every(check => check(model.stock));
-const available = hasStock({ stock: 2 })(stock => stock > 0);
+const hasStock: TModelPredicate<Inventory> = (_event, model) => model.stock > 0;
+const available = hasStock({ event: 1, meta: null }, { stock: 2 });
```

---

## [v0.5.1]

This patch release ships four improvements across `@yantrix/codegen`, `@yantrix/functions`, and `@yantrix/react`. The headline change is builtin tree-shaking for the `pure-javascript` and `pure-typescript` dialects: generated files now embed only the builtin functions actually referenced in the diagram notes and fork conditions, instead of the full ~750-line bundle. Lodash-es is removed as a runtime dependency of `@yantrix/functions`, replaced with native JS equivalents. No breaking changes are introduced.

### Other Changes

- `feat(codegen)`: `pure-js`/`pure-ts` generated output now tree-shakes builtins — `buildBuiltins.mjs` annotates each function block with `// @@begin: name` / `// @@end: name` markers at build time; `PureJavaScriptCodegen` collects referenced names from state notes and fork-condition chains, expands transitive inter-builtin dependencies, and passes the reduced set through `filterBuiltinsJS` before embedding; `PureTypeScriptCodegen` inherits the filtering for free; `getAllReferencedFunctions` added to `@yantrix/yantrix-parser`
- `feat(functions,codegen)`: replaced `lodash-es` with native builtins across `@yantrix/functions` and updated Python dialect codegen accordingly; eliminates the lodash peer dependency from generated `pure-js`/`pure-ts` bundles
- `fix(react,tests)`: replaced the bash-based fixture generation script with a portable `.mjs` equivalent and made the Python availability probe more robust across environments
- `fix(codegen,tests)`: corrected `formatByDialect` curry signature, resolved TypeScript type errors, switched Python test runner to `execFileSync`

---

## [v0.5.0]

This minor release completes the `inject/` user-function pipeline for all supported dialects, extends the Python built-in function set, and exposes the `--functionFile` CLI flag that was previously only reachable via the programmatic API. `@yantrix/codegen` gains a Python event-bus runtime and selective built-in emission for the `pure-js`/`pure-ts` dialects; `@yantrix/functions` ships corrected collection transformer signatures (`filterBy`, `find`, `sample`) with matching Python implementations. No breaking changes are introduced to existing consumers.

### New Features

#### `--functionFile` / `-f` CLI flag (`@yantrix/cli`)

`yantrix codegen` now accepts `--functionFile <path>` (alias `-f`) to supply a file of injectable user-defined functions. For JS/TS dialects the file is namespace-imported and each declared `inject/<name>` identifier is registered in `functionDictionary` at runtime. For the Python dialect the file is read verbatim and embedded in the generated module. Passing `--functionFile` with the `java` dialect throws a build-time error, consistent with the codegen-API behaviour. The interactive prompt mode (`-i`) also gained a corresponding step. Docs updated in `docs/integrations/050_cli.md` and `packages/cli/README.md`.

#### Python `find` and `sample` builtins (`@yantrix/functions`)

`packages/functions/src/python/transformers.py` now exports `find(collection, prop, value)` — returning the first dict in a list/dict-of-dicts where `dict[prop] == value`, or `None` — and `sample(iterable, n)` — returning `n` unique items sampled without replacement from a list, or `n` unique characters from a string. Both are included in the auto-generated `builtins.py.tpl` used by the Python codegen dialect. The existing `filter_by` function already matched the corrected TypeScript semantics.

#### Corrected collection transformer signatures (`@yantrix/functions`, `@yantrix/codegen`)

`filterBy`, `find`, and `sample` in the TypeScript runtime (`src/typescript/collections.ts`) were previously lodash re-exports with incompatible call signatures. They are now custom implementations accepting `(collection, prop, value)` for `filterBy`/`find` and `(iterable, n)` for `sample`, matching the Yantrix DSL semantics. The `builtins.js.tpl` (JS/TS/Pure dialects) was rebuilt to reflect these signatures.

#### Python event bus and selective built-in emission (`@yantrix/codegen`)

The Python dialect gained a full event-bus runtime (`event_bus.py.tpl`), enabling `emit/` and `subscribe/` statements in Python-targeted diagrams. Pure-JS and Pure-TS dialects now emit only the built-in functions referenced by the diagram rather than the full bundle, reducing output size. The codegen contributing documentation (`docs/contributing/`) was restructured into discrete concept pages.

### Other Changes

- `docs(syntax)`: expanded `subscribe` and `emit` reference pages; corrected fork syntax example
- `docs(codegen)`: `500_codegen.md` restructured into `05_testing_codegen.md` and concept-level contributing pages; Python dialect reference updated for event bus and pure-stdlib changes
- `docs(syntax/160_transformers)`: added `first`, `last`, `pluck`, `reverse`, `sort`, `round` precision entries carried in from the `more_function` branch

---

## [v0.4.7]

This patch refactors the `06-clock` example FSM from seven states and three separate tick actions (`TickSecond`, `TickMinute`, `TickHour`) down to four states and a single `Tick` action. Hand angles are now derived mathematically from a single `startTs` timestamp using `_currentTimestamp()` internally, so the consumer dispatches `Tick` at any frequency and the automata computes all three angles without conditional branching. No core package APIs are changed.

### Other Changes

- `refactor(examples/06-clock)`: replace three-timer architecture with a single 100 ms `IntervalTimerDataSource`; `CLOCK_TICK_SECOND`, `CLOCK_TICK_MINUTE`, `CLOCK_TICK_HOUR` events collapsed into `CLOCK_TICK`; `secMs`/`minMs`/`hourMs` removed from FSM state and event payloads
- `refactor(examples/06-clock)`: `ClockAutomata.mermaid` redesigned - `StartRun`, `TickSecond`, `TickMinute`, `TickHour` bypass states removed; new `TickProcess` bypass computes `secondAngle`, `minuteAngle`, `hourAngle` via `mod(div(mult(diff(#startTs, _currentTimestamp()), 360), periodUs), 360)`; `startTs` defaults to `_currentTimestamp()` via right-side default syntax

---

## [v0.4.6]

This patch releases two fixes for `@yantrix/codegen` and `@yantrix/codegen-tests`. `@yantrix/codegen` gains an opt-in `beautify` flag (exposed on `IGenerateOptions` and via `--beautify` on the CLI) that post-processes generated output through Prettier for JS/TS dialects and ruff for Python, eliminating the mixed-tabs-and-spaces ESLint errors previously produced in example projects. The same release corrects a long-standing parser misconfiguration where the `PureTypeScript` dialect was formatted with Prettier's `babel` parser instead of `typescript`. No breaking changes are introduced.

### Other Changes

- `fix(codegen-tests)`: corrected `.d.ts` test path in `pureTypeScript.test.ts` — `generateAndSaveFiles` writes to `generated/pts_dts/TrafficLightDTS.d.ts` (subdirectory) but the 8 affected tests constructed a flat path `generated/pts_dts_TrafficLightDTS.d.ts`; CI always failed with ENOENT because the flat artifact is never generated from scratch
- `docs(codegen)`: Python `forks/predicates` row in the feature support table corrected from ❌ to ✅; the `forks/module` template has been included in `python/module.eta` since v0.4.5

---

## [v0.4.5]

This patch adds three new codegen dialects (`PureJavaScript`, `PureTypeScript`, `Python`), a universal cross-dialect behavioral test suite, and a comprehensive typing cleanup across all generated TypeScript output. No breaking changes are introduced; existing `JavaScript` and `TypeScript` dialect consumers are unaffected.

### New Features

#### PureJavaScript and PureTypeScript dialects

`@yantrix/codegen` now exposes `ModuleNames.PureJavaScript` and `ModuleNames.PureTypeScript`. Both emit self-contained output with zero runtime imports from `@yantrix/core` — built-in functions are bundled inline at build time via `scripts/buildBuiltins.mjs`. PureTypeScript additionally emits a `.d.ts` declaration file alongside the `.js` module. The factory pattern (`create<ClassName>()`) replaces the class pattern; the returned instance is a plain object with `dispatch`, `getContext`, `state`, `lastAction`, `currentCycle`, `pause`, `resume`, `enable`, `disable`, and `destroy` accessors. Module-level helpers `getState`, `getAction`, `createAction`, `hasState`, `getEpoch`, `incrementEpoch`, and `createEventBus` are exported.

#### Python dialect

`ModuleNames.Python` generates a single self-contained `.py` file backed by `pydash`. Built-in functions are concatenated from `packages/functions/src/python/` at build time. The factory `create_<snake_name>()` returns a dict of lambda accessors. Module-level exports mirror the JS/TS API in snake_case: `states_dictionary`, `actions_dictionary`, `get_state`, `get_action`, `create_action`, `has_state`, `get_epoch`. Context reducers and `_get_default_context` are compiled from Yantrix notes. Inject `.py` functions are supported; forks/events/CoreLoop are not.

#### Universal behavioral test suite (`shared.test.ts`)

`packages/codegen-tests` gains `src/shared.test.ts`, which runs an identical 3-state circular automata through all five dialects and asserts the same state-sequence and dispatch behavior. PureTypeScript output is now saved into a subdirectory to preserve relative `./runtime.js` imports. Python tests run in a `describeExec` block guarded by `pythonCmd != null`. New fixture helpers: `behaviorSuite.ts` (`TBehaviorSpec`, `runBehaviorSuite`, `wrapClassFactory`, `wrapFunctoryFactory`) and updated `utils.ts` (`TFSMAdapter`, `IFSMInstanceBase`, `wrapInstance`, `generateAndSaveFiles`).

#### TypeScript strict-mode typing cleanup

All generated TypeScript output now satisfies `strict`, `noUnusedLocals`, `noUnusedParameters`, and `noUncheckedIndexedAccess`. Key changes: reducer parameters renamed to `_payload`, `_functionDictionary`, `_automata` (body uses module-level `functionDictionary`); `void` suppression replaced with `export` for module-level helpers; unsafe `!` assertions on state replaced with explicit null guards; `as any` on `FinalizationRegistry` replaced with intersection cast; event bus handler typed via `Parameters<BasicEventBus['subscribe']>[1]` contextual inference; `TStateId`/`TActionId` are named `number` aliases (not branded types).

### Other Changes

- `chore(hooks)`: pre-commit hook now only builds and tests packages with changed files; post-merge hook wired up
- `docs(codegen)`: patching guide updated with current strict-mode patterns; `void`/`!`/`as any` rows replaced with `export`/`??`/null-guard/intersection-cast/`Parameters<>` equivalents; new `functionDictionary` vs `_functionDictionary` sub-section added
- `docs(codegen)`: concept doc (`500_codegen.md`) updated — reducer signatures, `getDefaultContext` signature, and feature support table ("Opaque ID types" → "Named ID type aliases") reflect actual generated output

---

## [v0.4.4]

A maintenance patch for `@yantrix/codegen` and `@yantrix/automata` addressing code quality, test hygiene, and memory management. The `internalsMap` constant is consolidated into a single Eta template, `AutomataEventAdapter` and the `EventBus` mixin gain `[Symbol.dispose]` support, and `createEventBus` now returns an explicit cleanup function backed by a `FinalizationRegistry`. New test coverage is added for built-in scalar/collection functions, `define`/`inject` directives, and EventBus-driven automata internals.

### New Features

#### `internalExpression.eta` - single source of truth for internal function expressions

The duplicated `internalsMap` object (previously present in both `serializer.ts` and `calls.eta`) is replaced by a new template `js/shared/expressions/internalExpression.eta`. It accepts `{ functionName, automataRef, actionsDictionaryRef, statesDictionaryRef }` and uses a `switch/case` chain - no dictionary key dispatch - making it portable to template languages without first-class object access. `calls.eta` includes it directly; `serializer.ts` calls `eta.render` and uses `ReservedInternalFunctionNames` as the guard.

#### `[Symbol.dispose]` on `AutomataEventAdapter` and `EventBus`

`AutomataEventAdapter` (via the `createEventAdapter` mixin) and the `createEventBus` mixin both implement `[Symbol.dispose]`. The adapter clears all listeners and emitters; the bus pauses, drains the event stack, and clears the subscription map. Enables `using` declarations in scoped contexts such as tests. Requires Node >= 22.

#### `createEventBus` cleanup function and `FinalizationRegistry`

The generated `createEventBus(id, FSMs)` function now tracks every `EventBus.subscribe` call, exposes a `cleanup()` function that unsubscribes all handlers, and registers a `FinalizationRegistry` on the `automatas` object as a safety net. Return signature changes from `[EventBus, automatas]` to `[EventBus, automatas, cleanup]` (non-breaking for existing destructuring).

### Other Changes

- `internalsEventBus.test.ts`: added `afterEach(() => loop.stop())` in all three `CoreLoop` describe blocks; added `afterEach` to the vitest import
- New test files in `codegen-tests`: EventBus-driven epoch/cycle/chain-reaction tests, builtin scalar/collection function coverage, and advanced `define`/`inject` patterns including composition and fork predicates
- `package.json` engines bumped from `node >= 18` to `node >= 22` in root, `@yantrix/automata`, and `@yantrix/codegen` (`Symbol.dispose` requires V8 12.x, stable in Node 22)

---

## [v0.4.3]

A pure tooling patch with no API or behavioral changes. Build and test output is now
significantly less noisy: all turbo invocations use `--log-order=grouped` so per-package
logs no longer interleave, vitest switches to the compact `dot` reporter during runs, and
two new scripts (`pnpm run summary:build`, `pnpm run summary:test`) print quantitative
tables of source LoC, generated LoC, dist file counts, and test pass/fail totals after
each full build or test pass. All packages now write test reports to `test_reports/`, and
the package generator template is updated to match.

### Other Changes

- `turbo run` calls in all root scripts now pass `--log-order=grouped`, eliminating
  interleaved task output when building or testing with `--concurrency=4`
- `vitest` reporter changed from `default` to `dot` in the root config; detailed results
  remain in `test_reports/<pkg>.md` as before
- `tools/build-summary.mjs` added: post-build table showing src file count, LoC,
  generated LoC, and dist file count per package
- `tools/test-summary.mjs` added: post-test table aggregating suites, passed, failed, and
  total test counts from all `test_reports/*.md` files; exits with code 1 on failures
- `packages/core`, `packages/functions`, `packages/react` test scripts now write to
  `test_reports/` via `--outputFile`, completing the aggregate
- Package generator template (`packages/scripts/turbo/generators/templates/default/package.json.hbs`)
  updated to include `--outputFile=../../test_reports/{{name}}.md` so new packages are
  covered automatically
- `CLAUDE.md` gains a "Debugging Tests" section documenting how to get verbose output
  and read `test_reports/` for agentic test diagnosis
- `docs/contributing/index.md` gains a Common Operations table listing all root scripts
  with per-package and partial build/test variants
- `docs/contributing/01_advanced_managment.md` notes the `test_reports/` requirement for
  newly created packages
- `/commit` slash command added for safe, hook-aware commits with automatic ESLint fix
  and pre-commit hook recovery

---

## [v0.4.2]

This release standardises the naming of all built-in internal functions in the Yantrix DSL by
adding a leading `_` to every `current*` name, making them consistent with `_currentStateName`
and `_currentStateId` that were already documented with that prefix. The grammar is extended to
recognise `INTERNAL_FUNCTION_ID` tokens in function-call position, while `define/` and `inject/`
declarations retain the plain `ID` rule, so the `_` prefix is reserved for built-ins at the
grammar level. There are breaking changes in diagram syntax and in `@yantrix/functions`.

### Breaking Changes

#### Diagram syntax - all `current*` internal functions renamed

Every built-in internal function whose name began with `current` must now be written with a
leading underscore in Yantrix diagram notes:

| Old name | New name |
|---|---|
| `currentEpoch()` | `_currentEpoch()` |
| `currentStateId()` | `_currentStateId()` |
| `currentStateName()` | `_currentStateName()` |
| `currentActionId()` | `_currentActionId()` |
| `currentActionName()` | `_currentActionName()` |
| `currentCycle()` | `_currentCycle()` |
| `currentTimestamp()` | `_currentTimestamp()` |
| `currentTime()` | `_currentTime()` |

Any diagram note using the old names will fail to parse after this update.

#### `@yantrix/functions` - `currentTimestamp` and `currentTime` removed from `internalFunctions`

`internalFunctions.currentTimestamp` and `internalFunctions.currentTime` are no longer exported.
These two functions are now injected at codegen time (like `_currentEpoch` and `_currentCycle`)
rather than being registered in the runtime `FunctionDictionary`. Code that called
`functionDictionary.register(internalFunctions)` and relied on these two keys being present must
be updated; the remaining exports (`random`, `weightedRandom`) are unchanged.

### New Features

#### Grammar - `INTERNAL_FUNCTION_ID` terminal (`@yantrix/yantrix-parser`)

A new terminal `INTERNAL_FUNCTION_ID: /_[a-zA-Z][a-zA-Z0-9_]{0,254}/` is added to the Langium
grammar. `FunctionCall.name` now accepts either `ID` or `INTERNAL_FUNCTION_ID`, so `_`-prefixed
names are valid in expression position. `DefineFunction`, `NestedDefineFunction`, `define/`, and
`inject/` declarations still use the plain `ID` rule, enforcing at the grammar level that user
functions cannot shadow built-in internal names.

#### Codegen-time resolution for `_currentTimestamp` and `_currentTime` (`@yantrix/codegen`)

`_currentTimestamp()` and `_currentTime()` are now resolved at codegen time alongside the other
internal functions. Two module-level helpers, `_getCurrentTimestamp()` and `_getCurrentTime()`,
are emitted into generated files by `js/shared/dictionaries/runtime.eta`; the `internalsMap` in
both `serializer.ts` and `calls.eta` maps the DSL names to these helpers. No runtime
`FunctionDictionary` registration is required for either function.

#### Expanded internals test coverage (`@yantrix/codegen-tests`)

`automataInternals.test.ts` gains a new `describe` block that generates a two-state diagram
capturing all eight internal functions into context properties and asserts their values both
before and after a dispatch. The test documents the observed timing semantics: `_currentStateId`
and `_currentCycle` reflect the pre-transition values inside a state's context reducer because
`automata.state` and `incrementCycle()` are updated only after the root reducer returns;
`_currentActionId` and `_currentActionName` correctly reflect the dispatched action because
`this.lastAction` is set at the start of each `getNew()` call inside the generated root reducer.

---

## [v0.4.1]

### Other Changes

#### `@yantrix/codegen` - ETA template structure completion

Completed the migration from template-literal string builders to ETA templates in
`@yantrix/codegen`. All code generation now goes through `.eta` files exclusively.

- Moved `shared/` templates into `js/shared/` — shared templates are only relevant
  to JS/TS targets, not future language targets
- Unified JS and TS context templates via an `it.hasTypes` flag; `ts/context/` removed
- Shared root reducer implementation (`js/class/reducer/`) used by both JS and TS
  output via `hasTypes` conditionals, eliminating the duplicate `ts/class/rootReducer.eta`
- `expressions/core.ts` and `expressions/serializer.ts` now call `eta.render()` instead
  of producing code via template literals; `setupExpressions()` dispatch pattern preserved
- Collapsed single-file subfolders, merged files under 15 LoC, split files over 40 LoC
- Net result: 60 -> 51 template files, all codegen-tests passing

---

## [v0.4.0]

This release delivers a major overhaul of `@yantrix/codegen`, replacing the legacy
inline string-concatenation serializers with a hierarchical **Eta template engine**,
and merges the `feat-internals-context` refactor that changes how automata-internal
variables are exposed to generated context reducers.

### Breaking Changes

#### `@yantrix/codegen` - Eta template engine

The code-generation backend was rewritten from scratch. Instead of assembling output
via serializer classes with inline template strings (using `%PLACEHOLDER%` syntax), the
engine now uses [Eta](https://eta.js.org/) external `.eta` template files composed
through `include()` directives.

**Entry point is unchanged** - `generateAutomataFromStateDiagram()` signature and
behaviour are preserved. Only the internal implementation differs.

#### `@yantrix/functions` - Removed `internalFunctions` state/action closures

`packages/functions/src/internals.ts` was deleted. The following runtime closures are
**no longer exported**:

- `internalFunctions.currentStateId(cls)`
- `internalFunctions.currentStateName(cls, dict)`
- `internalFunctions.currentActionId(cls)`
- `internalFunctions.currentActionName(cls, dict)`
- `internalFunctions.currentCycle(cls)`

These are now injected at **codegen time** as direct runtime expressions inside context
reducers (see "Internals context injection" below).

`internalFunctions` still exists and exports `{ currentTimestamp, currentTime, random, weightedRandom }`.

### New Features

#### Eta template engine (`@yantrix/codegen`)

- All code generation is now driven by `.eta` template files under
  `packages/codegen/src/core/templates/`.
- Template hierarchy: `js/module.eta` and `ts/module.eta` are the root entry points;
  they compose `shared/`, `js/`, and `ts/` sub-templates.
- Post-build step (`copyTemplates.sh`) copies templates to `dist/templates/` so they
  are available at runtime.

#### Template consolidation

- Reduced template count from **120 to 62 files** by inlining all independent templates
  under 10 LoC into their same-level `module.eta` files, and collapsing single-include
  pass-through modules.

#### Internals context injection

Instead of registering internal functions in the `FunctionDictionary` at runtime,
codegen now injects automata-internal values as direct expressions inside context
reducers:

| Yantrix expression | Generated expression |
|---|---|
| `currentEpoch()` | `getEpoch()` |
| `currentStateId()` | `automata.state` |
| `currentStateName()` | `Object.keys(statesDictionary).find(...)` |
| `currentActionId()` | `automata.lastAction` |
| `currentActionName()` | `Object.keys(actionsDictionary).find(...)` |
| `currentCycle()` | `automata.currentCycle` |

`getEpoch()` / `incrementEpoch()` are module-level functions defined in the generated
file; the `epoch` counter is global across all automata instances.

#### Cycle counter moved to base class

`GenericAutomata.dispatch()` now calls `this.incrementCycle()` directly (previously
called from the generated `rootReducer`). The generated `rootReducer` no longer emits
`this.incrementCycle()`.

#### Action hash collision fix

Fixed a bug where `[*] --> State: ActionA` and `AnotherState --> State: ActionB`
targeting the same state caused `ActionB` to be silently dropped because the
`actionToStartStateMatrix` spread overwrote existing `actionsPath` entries. Transitions
are now merged rather than replaced.

#### New `IInternalsContext` types (`@yantrix/automata`)

Added `packages/automata/src/types/internalsContext.ts` with:

- `ILoopInternalsContext` - `currentEpoch`
- `IAutomataInternalsContext` - `currentStateId`, `currentStateName`, `currentCycle`
- `IActionInternalsContext` - `currentActionId`, `currentActionName`
- `IInternalsContext` - combines all three

### Other Changes

- **`@yantrix/react`**: Migrated tests from deprecated React 18 `act()` to
  `@testing-library/react`.
- **`comparison/01-feedback-machine`**: Added yantrix implementation alongside the
  existing xstate version, with smoke tests.
- **`examples/`**: Removed stale pre-generated automata fixtures (they are regenerated
  at build time).
- **Build chain**: Updated `turbo.json`, root `package.json` scripts, and
  `pnpm-lock.yaml` to support the new build order and example packages.
- **`packages/yantrix-parser`**: Normalized generated grammar/module files to LF line
  endings.

---

## [v0.3.0]

This release rewrites `@yantrix/yantrix-parser` on top of the Langium grammar toolchain,
replacing the hand-rolled Jison parser with a generated, type-safe grammar and module
pipeline. `@yantrix/automata` gains a formal `setEventAdapter` API, and `@yantrix/core`'s
`CoreLoop` is updated to use it. Several method and parameter renames break the public API.

### Breaking Changes

- `reduceQueue()` renamed to `stateWithContext()` in the automata dispatch interface -
  callers assembling the next state-context pair must update the call site.
- The action parameter in dispatch-related signatures was renamed from `action` to
  `actionWithPayload` throughout `@yantrix/automata` and `@yantrix/core`.
- Generated automata and example packages updated to import from `@yantrix/core` instead
  of package-local paths - any manually maintained generated files must be regenerated.

### New Features

#### Langium parser rewrite (`@yantrix/yantrix-parser`)

The entire parser was rewritten using [Langium](https://langium.org/). The grammar is
now declared in `.langium` files, and the module, AST types, and parser are all
generated by the Langium toolchain. This resolves a class of ambiguity and
operator-precedence bugs that were difficult to fix in the Jison grammar, and provides
a typed AST for downstream consumers.

#### `setEventAdapter` on `GenericAutomata`

`GenericAutomata` now exposes a `setEventAdapter(adapter)` method for registering or
replacing the event adapter at any point in the automata lifecycle. Previously the
adapter field had to be assigned directly. `CoreLoop` was updated to call
`setEventAdapter` instead of writing the field, and its event adapter handling lifecycle
was improved to correctly tear down and re-initialize when the adapter changes.

#### FSM type guards and initialization

`fix: refactor FSM initialization and type guards` - the factory functions for creating
FSM instances now perform stricter runtime type guards, preventing invalid initial states
from being accepted silently.

#### Context typing generics in `@yantrix/react`

`useFSM` and `useFSMWithSelector` now accept a context type generic parameter, so the
inferred type of `context` inside selector functions no longer falls back to `unknown`.

#### Parser test coverage

- Enhanced `keyItem` handling tests with new fixtures covering edge cases.
- Parser tests extended with additional cases for context declarations and key item
  defaults.
- `validateFunctionNesting` call added to the parser validation pass to reject
  illegally nested function expressions at parse time.

### Other Changes

- **docs**: Architecture diagrams for the Yantrix runtime event flow and code generation
  pipeline added to the docs site (two separate PRs, `#44` and `#45`).
- **fix**: Removed an unnecessary `--host` flag from example `package.json` dev-server
  scripts.
- **fix**: Updated generated automata imports in the React example package to use
  `@yantrix/core`.

---

## [v0.2.1]

A focused patch release for `@yantrix/react`. The `useFSM` hook gains a selector
variant and versioned store updates; `GenericAutomata` gets initial context support.
Several type-level fixes round out the React integration.

### New Features

#### `useFSMWithSelector` (`@yantrix/react`)

New hook for memoized sub-state selection from FSM context. Accepts a selector function
and only triggers re-renders when the selected slice of context changes, not on every
dispatch. Internally keyed on `currentCycle` - subscribers re-render only when the
automata cycle counter increments, not on every render pass.

#### Initial context on `GenericAutomata`

`GenericAutomata` now accepts an `initialContext` object at construction time and merges
it into the context of the first state. This allows pre-populating context before the
first dispatch without a synthetic initial action.

### Fixes

- **`fix: add dispatchWrapper`** - dispatch in `useFSM` and `useFSMWithSelector` is now
  wrapped to guarantee that context-change detection is bypassed for void/no-op actions,
  eliminating spurious re-renders.
- **`fix: removing context change checks in dispatchWrapper`** - a prior check inside
  the wrapper caused unnecessary re-renders when dispatch returned a context object that
  was referentially different but structurally identical.
- **`fix: refine type definitions for dispatch`** - `dispatch` in `useFSM` and
  `useFSMWithSelector` is now typed to accept the full union of valid action types.
- **`fix(core): reserved internal function name check`** - codegen now rejects automata
  definitions that declare a user function with the same name as a built-in internal
  (`currentStateId`, `currentCycle`, etc.); adds `automata` as an implicit argument to
  generated reducers.
- **`fix: separate store per FSM`** - each `useFSM` call now creates an isolated Zustand
  store; previously all instances shared a single store, causing cross-automata state
  leaks.
- **`build(deps): remove use-sync-external-store`** - the explicit polyfill dependency
  was removed from `@yantrix/react`; React 18's built-in version is used instead.

---

## [v0.2.0]

This release introduces `CoreLoop` and the event bus integration layer in
`@yantrix/core`, alongside `DataSource`/`DataDestination` adapter types for wiring
automata to external data endpoints. `EventBusAwareEventAdapter` is removed and replaced
by `AutomataEventAdapter`. Two new examples (clock and weather report) demonstrate the
full CoreLoop-driven flow.

### Breaking Changes

#### `EventBusAwareEventAdapter` removed (`@yantrix/core`)

`EventBusAwareEventAdapter` has been removed from the public exports of `@yantrix/core`
and from the `buildAdapter` factory function. Replace usages with `AutomataEventAdapter`,
which provides the same contract with a cleaner lifecycle.

### New Features

#### `CoreLoop` (`@yantrix/core`)

New class that drives a `GenericAutomata` instance on a repeating event loop, connecting
it to an `EventBus`. Key methods:

- `publishToBus(event, meta?)` - dispatches an event onto the bus from within the loop
  body.
- Events emitted during a state transition are queued internally and re-dispatched on
  the next tick, preventing re-entrancy.

#### `DataSource` and `DataDestination` adapters (`@yantrix/core`)

Two new adapter types for connecting automata to external read/write data endpoints.
`DataSource` feeds data into an automata's action payload; `DataDestination` receives
context snapshots on each dispatch. Both integrate with `buildAdapter`.

#### `uniqId` utility

`waitForState`, `waitForEventOnce`, and related async helpers received JSDoc annotations;
a `uniqId()` helper was added for generating stable correlation IDs used inside
`CoreLoop`.

#### Examples

- **clock example** - demonstrates a time-based automata driven by `CoreLoop`, updating
  a context field on each tick.
- **weather report example** - end-to-end walkthrough of `CoreLoop`, `EventBus`,
  `DataSource`, and context reducers implemented as a `WeatherReportAutomata`. Includes
  packet-level automata tests for `WeatherReportAutomata` and `CoreLoop` behavior with a
  stubbed automata.

### Other Changes

- **`fix: internals in TS codegen`** - TypeScript-target codegen now correctly emits
  references to `internalFunctions` closures; the JS target was already correct.
- **`fix: test race condition`** - an async teardown race in `CoreLoop` tests was
  resolved by awaiting the loop's stop promise before assertions.
- **`fix: UI_RENDER event type`** - the event payload type was changed from an empty
  object literal to a plain `object` to prevent spurious type errors in consumers.
- **`docs: architecture`** - the architecture section of the docs site was expanded with
  more detail on the event bus and adapter lifecycle.

---

## [v0.1.0]

This release establishes `@yantrix/core` as a dedicated package, expands the built-in
function library with internal state introspection functions and Python-parity math/stats
functions, and adds `inject()` syntax to the Yantrix DSL so raw host-language expressions
can be embedded in context reducers. The VitePress docs site gains full-screen Mermaid
diagram support.

### Breaking Changes

#### `@yantrix/core` package introduced

Utilities that were previously scattered across `@yantrix/automata` and `@yantrix/codegen`
are now consolidated into a dedicated `@yantrix/core` package. Consumers that imported
from the old locations must update their import paths.

### New Features

#### Internal functions (`@yantrix/functions`)

A new `internalFunctions` export provides runtime closures for reading automata-internal
state from within context reducers:

- `currentStateId(cls)` - returns the numeric state enum value of the active state
- `currentStateName(cls, dict)` - returns the string key of the active state
- `currentActionId(cls)` - returns the numeric action enum value of the last dispatched
  action
- `currentActionName(cls, dict)` - returns the string key of the last dispatched action
- `currentCycle(cls)` - returns the current dispatch cycle counter
- `currentTimestamp()`, `currentTime()` - wall-clock helpers
- `random()`, `weightedRandom(weights)` - moved from math category into internals

`GenericAutomata` gains two new fields to support these closures:

- `currentCycle` - incremented on every `dispatch()` call
- `lastAction` - stores the most recently dispatched action ID after each transition

A module-level epoch counter is introduced with `getEpoch()` / `incrementEpoch()`
wrappers; the epoch is global across all automata instances in a module.

#### `inject()` syntax in the Yantrix DSL (`@yantrix/yantrix-parser`, `@yantrix/codegen`)

A new `inject/` prefix in the Yantrix grammar allows embedding raw host-language
expressions directly into context reducers. The codegen backend emits the injected
expression verbatim into the generated reducer body, bypassing the normal function-call
translation. Additional parser tests cover inject expressions in state note declarations.

#### Built-in function library expansion (`@yantrix/functions`)

- **Python-parity replacements**: TypeScript implementations of `pydash`/`lodash`
  functions replaced with custom pure-TS versions for tree-shaking compatibility.
- `refactor(maths): mult()` - fixed multiplication overloads for mixed-type arguments.
- `perf: function performance` - hot-path arithmetic and predicate functions optimized.
- `fix: sumProduct` - incorrect accumulation when argument lists contained mixed numeric
  types.
- `fix(functions): lookup` - two separate edge-case fixes for the lookup predicate when
  the search value is `null` or the list contains object entries.
- `chore(functions): len` - `len()` now throws on non-iterable arguments instead of
  returning `NaN`.
- `choose()` added to the conditionals category.
- New test files: `maths.test.ts`, `special_maths.test.ts`, `predicates.test.ts`,
  `transformers.test.ts`, `conditionals.test.ts`.

#### VitePress full-screen diagrams

Mermaid diagrams in the docs site now render with a full-screen toggle button,
making large state diagrams usable in the documentation.

### Other Changes

- **`fix: node < 20 compatibility`** - replaced Node 20-only `Array.prototype.at()` and
  `structuredClone()` calls in the parser with compatible equivalents.
- **`fix: TypeScript declaration inference`** - the inferred return type of the default
  export in several packages triggered `the inferred type of 'default' cannot be named
  without a reference to '*'`; fixed by adding explicit type annotations.

---

## [v0.0.2]

Post-release documentation and CI hardening. No API changes.

- **`feat: @yantrix/cli readme`** - added a simple usage scenario with a worked example
  showing the full `yantrix codegen` invocation.
- **`feat: @yantrix/codegen readme`** - expanded with more example code illustrating
  generated automata class structure.
- **`feat: npm badges`** - version and license badges added to each package readme for
  npm registry display.
- **`feat: set-swap-space in CI`** - added a swap-space provisioning step to the GitHub
  Actions check workflow to prevent out-of-memory failures on large monorepo builds.
- **`feat: concurrency groups in CI`** - workflows now cancel outdated runs for the same
  branch, preventing queue buildup on rapid pushes.
- **`fix: TypeScript declaration inference`** - `the inferred type of 'default' cannot
  be named without a reference to '*'` resolved with explicit type annotations on
  affected exports.
- **`fix: remove unnecessary concurrency`** from the test pipeline step that was causing
  sequential test shards to run in parallel unintentionally.
- **`fix: replace image paths with URLs`** in package readmes so images render correctly
  on the npm registry (which does not serve relative paths).
- **`fix: add missing deps installation`** step added to the CI workflow that was running
  before the `pnpm install` step completed.

---

## [v0.0.1]

Initial public release. Yantrix is a TypeScript framework for building automata-driven
applications through declarative code generation. Business logic is expressed as
Mermaid state diagrams annotated with a purpose-built DSL; the CLI and codegen engine
emit fully-typed, runnable automata classes. The framework ships ten packages covering
the FSM runtime, parser, code generator, CLI, function library, and integrations for
React and Redux.

### Packages

#### `@yantrix/automata` - FSM runtime

The execution engine for finite state machines. The central class is `GenericAutomata`,
constructed via the `createAutomata<StateType, ActionType, EventType, ContextType,
PayloadType, EventMetaType>()` factory function. Public API:

- **State and context**: `getState()`, `setState()`, `getContext()`, `setContext()`
- **Dispatch**: `dispatch(action)` - runs the action through the `rootReducer` and
  updates state and context atomically
- **Action queue**: `clearActionQueue()`, `collapseActionQueue()`, `consumeAction(count)`
  for batching and replaying action sequences
- **Lifecycle**: `enable()`, `disable()`, `pause()`, `resume()`, `isEnabled()`,
  `isPaused()`
- **Event adapter**: `getEventAdapter()`, `setEventAdapter()`
- **Function registry**: `getFunctionRegistry()`, `setFunctionRegistry()`

Supporting containers follow the Dictionary pattern: `ActionDictionary`,
`StateDictionary`, `EventDictionary`, `FunctionDictionary`. The automata itself is
assembled from composable mixins (`BasicValidatorContainer`, `BasicActionContainer`,
`BasicEventContainer`, etc.), so capabilities can be extended without modifying the base
class.

#### `@yantrix/codegen` - Code generation

Transforms a parsed `TStateDiagramMatrix` into a runnable automata class for multiple
target languages. Single entry point: `generateAutomataFromStateDiagram(diagram,
options)`. Options:

- `outLang: ModuleNames` - target language: `TypeScript` (default), `JavaScript`,
  `Python`, `Java`
- `constants` - JSON-stringified key-value pairs injected as typed constants into the
  generated file

State notes in the Mermaid diagram are parsed as Yantrix DSL declarations and compiled
into context reducer logic inside the generated class.

#### `@yantrix/functions` - Built-in function library

70+ pure functions for use inside Yantrix DSL expressions (context reducers, event
payload transforms). Categories:

- **Conditionals**: `if(condition, trueVal, falseVal)`, `case(...)`, `coalesce(...)`
- **Binary predicates**: `and(...)`, `or(...)`, `not(x)`, `none(...)`
- **Numeric predicates**: `isEven`, `isOdd`, `isInteger`, `isEqual`, `isGreater`,
  `isLess`, `isNegative`, `isPositive`
- **Lookup predicates**: `contains(collection, value)`, `has(obj, key)`, `isNull(x)`
- **Arithmetic**: `add`, `diff`, `mult`, `div`, `pow`, `inc`, `dec`, `neg`, `inv`,
  `mod`, `trunc`, `ceil`, `round`
- **Special math**: `sin`, `cos`, `sqrt`, `log`, `ln`, `lg`, `deg`, `rad`
- **Statistics**: `max`, `min`, `avg`, `med`, `sum`, `sumsq`, `sumProduct`
- **List transformers**: `len`, `lookup`, `indexOf`, `filterBy`, `find`, `left`, `right`
- **String transformers**: `substr`, `strlen`, `strLeft`, `strRight`, `strIndexOf`

#### `@yantrix/cli` - `yantrix codegen` command

Interactive CLI for diagram-to-code generation. Usage:

```
yantrix codegen [diagramFile]
  --language, -l    TypeScript | JavaScript | Python | Java
  --outfile, -o     output file path
  --className, -c   generated class name
  --constants, -j   JSON string of constants to inject
  --constantFile, -J  path to JSON constants file
  --eval, -e        evaluate a diagram string inline (no file needed)
  --verbose         verbose output
  --interactive, -i step-by-step interactive mode
```

#### `@yantrix/yantrix-parser` - Yantrix DSL

Jison-based parser for the Yantrix expression language used in state diagram notes.
Statement types: `INITIAL_STATE`, `CONTEXT_STATEMENT`, `EMIT_STATEMENT`,
`SUBSCRIBE_STATEMENT`, `DEFINE_STATEMENT`. Expressions support function calls, data
objects, conditionals, payload/context/constant references, and literal values.

#### `@yantrix/mermaid-parser` - Diagram parsing

Parses Mermaid state diagram syntax into a `TStateDiagramMatrix` - a typed AST of
states, transitions, and action chains that feeds the codegen pipeline.

#### `@yantrix/react` - React integration

`useFSM()` hook for integrating a `GenericAutomata` instance into a React component
tree, backed by a Zustand store for subscription and re-render scheduling.

#### `@yantrix/redux` - Redux integration

`connectReduxAutomata(id, automata, dispatch)` wires a `GenericAutomata` instance into a
Redux store. `useReduxAutomata(id)` retrieves the connected instance by ID. Middleware
translates automata state-transition events into Redux actions.

#### `@yantrix/utils`

Shared type casts, type guards, predicate helpers, and test fixtures used across the
monorepo.
