---
title: PureJS / PureTS Dialect Template Reference
---

# PureJS / PureTS Dialect Template Reference

PureJavaScript and PureTypeScript use the same JavaScript templates. Their generated machines run as ES modules without importing Yantrix packages. For executable examples of each layout, see the [Pure Dialects API](../integrations/160_pureAPI.html).

## Output layout

| Output | Entry template | Contents |
| --- | --- | --- |
| Standalone JavaScript | `pure-js/module.eta` | Built-ins, private runtime helpers and exported machine API in one module |
| `<ClassName>.js` in multi-file output | `pure-js/automata.eta` | Machine API and an import from `./<ClassName>.runtime.js` |
| `<ClassName>.runtime.js` in multi-file output | `pure-js/runtime/standalone.eta` | Exports `builtInFunctions`, `createFunctionRegistry` and `createEventAdapter` |

`scripts/buildBuiltins.mjs` builds `pure-js/runtime/builtins.js.tpl` from `@yantrix/functions`. The PureJavaScript template model's `builtins` field contains the blocks for referenced built-ins and their dependencies. When `functionFilePath` is supplied, the whole bundle is available to the registry and the machine imports the supplied module specifier. Resolve a relative specifier from the location of the generated machine.

Pure TypeScript renders `pure-ts/declarations.eta` for the machine module and `pure-ts/runtime.eta` for the split runtime. Both include `pure-ts/sharedTypes.eta`. `generateAutomataFiles` with `layout: 'standalone'` returns the standalone JavaScript and its machine declaration. The CLI writes that pair using the chosen outfile basename.

## Machine templates

| Template | Responsibility |
| --- | --- |
| `js/shared/imports/namespace` | Namespace import for the injected function module, when supplied |
| `pure-js/runtime/module` | Private registry and adapter constructors for standalone output |
| `pure-js/functions/module` | Export `functionDictionary` and register diagram-defined and injected functions |
| `js/shared/forks/module` | Predicates for fork and choice states |
| `pure-js/dictionaries/module` | Dictionaries, identity name maps, transition table and module epoch |
| `pure-js/events/module` | Factories for the diagram's adapter and its event bus |
| `js/context/module` | Reducers and default context shared with the class-based generator |
| `pure-js/factory/module` | Factory, instance lifecycle, action dispatch and lookup helpers |

## Machine exports

| Export | Contract |
| --- | --- |
| `statesDictionary`, `actionsDictionary`, `eventDictionary` | Look up a numeric ID by name. Event IDs are assigned in the current realm. |
| `actionsMap`, `statesMap` | Name-to-name identity maps |
| `functionDictionary` | Configured registry supporting `get`, `register`, `call`, `has` |
| `getEpoch()` | Read the machine module's epoch. The counter and its increment function are private. |
| `getState(name)`, `getAction(name)`, `createAction(name, payload)`, `hasState(instance, name)` | State and action helpers |
| `create<ClassName>EventAdapter(owner?)` | Construct an adapter with the diagram's listener and emitter registrations. Each factory instance owns one. |
| `createEventBus(id, factories)` | Instantiate the record of factories and return `[bus, instances, cleanup]` |
| `create<ClassName>()`, `default` | Create an independent instance with its own state, context, adapter and action queue |

The `T<ClassName>Instance` declaration describes the returned instance. `TActions<ClassName>` is the union of public action names. The parity contract covers the observable `FSM` state, context and emitted events for the same diagram and inputs.
