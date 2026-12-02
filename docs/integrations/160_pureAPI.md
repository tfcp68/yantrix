---
title: Pure Dialects API
---

# Pure Dialects API

`pure-javascript` and `pure-typescript` generate ES modules that run without Yantrix packages. Pure TypeScript adds declarations for TypeScript consumers. For the class-based dialects, see the [JavaScript API](150_JSAPI.html). Python has its own [API guide](170_pythonAPI.html).

Parity with class-based TypeScript applies to the observable behavior of the generated `FSM`. Given the same diagram and sequence of `Actions` and `Events`, the committed `State`, local `Context`, and emitted `Events` should agree across all three targets.

## Generate a machine

Save this diagram as `TrafficLight.mermaid`. A `tick` event triggers the `Switch` action. Each transition to `Green` increments `visits` and emits `changed`.

```mermaid
stateDiagram-v2
    [*] --> Red
    Red --> Green: Switch
    Green --> Red: Switch
    note right of Red
        +Init
        subscribe/tick Switch
    end note
    note right of Green
        #{visits = 0} <= inc(#visits = 0)
        emit/changed
    end note
```

In a Node project with `"type": "module"`, install `@yantrix/codegen` and `@yantrix/mermaid-parser` for generation. The following `generate.mjs` demonstrates both output APIs. Run `node generate.mjs pure-javascript` or `node generate.mjs pure-typescript` in the diagram's directory.

```js [generate.mjs]
import { readFile, writeFile } from 'node:fs/promises';
import { generateAutomataFiles, generateAutomataFromStateDiagram } from '@yantrix/codegen';
import { createStateDiagram, parseStateDiagram } from '@yantrix/mermaid-parser';

const source = await readFile('TrafficLight.mermaid', 'utf8');
const diagram = await createStateDiagram(await parseStateDiagram(source));
const options = {
  className: 'TrafficLight',
  outLang: process.argv[2] ?? 'pure-typescript',
  functionFilePath: process.argv[3],
};

const standalone = await generateAutomataFromStateDiagram(diagram, options);
await writeFile('standalone.js', standalone);

const files = await generateAutomataFiles(diagram, options);
for (const [filename, contents] of Object.entries(files)) {
  await writeFile(filename, contents);
}
```

| Entry point | Pure JavaScript output | Pure TypeScript output |
| --- | --- | --- |
| `generateAutomataFromStateDiagram` | One JavaScript string with the runtime inline | Same JavaScript string |
| `generateAutomataFiles` (default layout) | `TrafficLight.js`, `TrafficLight.runtime.js` | The same two modules plus `TrafficLight.d.ts` and `TrafficLight.runtime.d.ts` |
| `generateAutomataFiles` with `layout: 'standalone'` | Standalone `TrafficLight.js` | Standalone `TrafficLight.js` and `TrafficLight.d.ts` |
| CLI with `-c TrafficLight -o custom.js` | Standalone `custom.js` | Standalone `custom.js` and `custom.d.ts`, exporting the `createTrafficLight` factory |

Keep the machine and its runtime together. Machines with distinct class names can share one output directory. In multi-file output, import `builtInFunctions`, `createFunctionRegistry` and `createEventAdapter` from `./TrafficLight.runtime.js`. The machine module exports the configured `functionDictionary` and its own `createTrafficLightEventAdapter()` factory in both layouts.

### Inject a function

Without a function file, codegen includes the built-ins used by the diagram and their dependencies (`inc` uses `add`). Supplying a function file includes the full built-in set. To try it, replace the contents of the `Green` note with this block:

```text [green-note]
inject/double
#{visits = 0} <= double(inc(#visits = 0))
emit/changed
```

Save this module as `custom.js` and run `node generate.mjs pure-typescript ./custom.js`.

```js [custom.js]
export const double = value => value * 2;
```

The generated machine imports the supplied path as an ES module in both layouts. Ship `custom.js` alongside the machine for this relative path. The function is available through `functionDictionary.get('double')` and to diagram expressions.

## Factory and dictionaries

Import `createTrafficLight` as a named or default export. Each call creates an independent machine. `statesDictionary`, `actionsDictionary`, and `eventDictionary` map names to numeric IDs. `statesMap` and `actionsMap` map names to themselves, for example `statesMap.Green === 'Green'`. `getEpoch()` reads the transition counter shared by instances from that machine module.

```js [dispatch.js]
import assert from 'node:assert/strict';
import createTrafficLight, { actionsMap, createAction, getEpoch, getState, hasState, statesMap } from './TrafficLight.js';

const light = createTrafficLight();
const before = getEpoch();
const snapshot = light.dispatch(createAction(actionsMap.Switch, {}));
assert.equal(snapshot.state, getState(statesMap.Green));
assert.equal(hasState(light, 'Green'), true);
assert.equal(getEpoch(), before + 1);
```

`dispatch()` and `getContext()` return `{ state, context }`. The instance also exposes `state`, `context`, `lastAction`, and `currentCycle`. `getAction(name)` looks up an action ID and `createAction(name, payload)` pairs it with a payload.

### Lifecycle

A new machine runs its initial `Reducer` once at cycle 1. Construction publishes no `Events`. `pause()` queues actions. `disable()` preserves queued actions and an unpaused, disabled machine discards new ones. After `enable()`, the next `resume()` or unpaused dispatch replays the queue. `disable(true)` clears it.

```js [lifecycle.js]
import assert from 'node:assert/strict';
import { createAction, createTrafficLight, statesDictionary } from './TrafficLight.js';

const light = createTrafficLight();
const next = createAction('Switch', {});
light.pause().dispatch(next);
light.disable().resume();
assert.equal(light.state, statesDictionary.Red);
light.enable().resume();
assert.equal(light.state, statesDictionary.Green);

light.pause().dispatch(next);
light.disable(true).enable().resume();
assert.equal(light.state, statesDictionary.Green);
```

An enabled, unpaused dispatch of a declared action advances `currentCycle` once, even if the state has no transition for that action. Queue replay through `resume()` leaves the cycle unchanged. `destroy()` clears that instance's queue and emission subscriptions and removes the listeners and emitters registered on its adapter.

### Events and adapters

Pass `createEventBus()` a record of named factories. It constructs one instance per entry and returns `[bus, instances, cleanup]`. Each instance has its own `eventAdapter`, preconfigured with its diagram's subscriptions and emissions. `addEventEmitter(stateId, callback)` passes the callback **one transition entry** containing `state`, `context`, `action` and `cycle`. Return an `{ event, meta }` object to publish it. Emissions run after commit, including explicit self-transitions and queued transitions when replayed.

```js [events.js]
import assert from 'node:assert/strict';
import { createEventBus, createTrafficLight, eventDictionary, statesDictionary } from './TrafficLight.js';

const [bus, { north, south }, cleanup] = createEventBus('junction', {
  north: createTrafficLight,
  south: createTrafficLight,
});
north.eventAdapter.addEventEmitter(statesDictionary.Red, ({ state, context }) => ({
  event: eventDictionary.changed,
  meta: { state, visits: context['visits'] },
}));
const tick = { event: eventDictionary.tick, meta: {} };
try {
  bus.dispatch(tick); // Both lights turn green and emit their diagram's changed event.
  bus.dispatch(tick); // Only north emits the additional event on red.
  assert.equal(north.state, statesDictionary.Red);
  assert.equal(south.state, statesDictionary.Red);
  assert.deepEqual(bus.getEventStack().at(-1)?.meta, { state: statesDictionary.Red, visits: 1 });

  north.destroy();
  bus.dispatch(tick);
  assert.equal(north.state, statesDictionary.Red);
  assert.equal(south.state, statesDictionary.Green);
} finally {
  cleanup(); // Disconnect both instances from the bus.
}
bus.dispatch(tick);
assert.equal(south.state, statesDictionary.Green);
```

Independently generated machines in the same JavaScript realm share an ID for each `Event` name. IDs for names with colliding hashes depend on module load order. When persisting events or sending them to another process, store their names and resolve them against the destination's `eventDictionary`.

The generated bus connects these plain factory instances directly. For the package `CoreLoop` and `AutomataSlice` integration, see the [class-based JavaScript API](150_JSAPI.html).

### Pure TypeScript declarations

Import the factory as a value and the instance and ID types with `import type`. State and action names and IDs are literal types derived from this diagram. Event names are also known, while their IDs have type `number` because the realm assigns them at module load time.

```typescript [typed.ts]
import assert from 'node:assert/strict';
import { createTrafficLight, statesDictionary } from './TrafficLight.js';
import type { TStateId, TTrafficLightInstance } from './TrafficLight.js';

const light: TTrafficLightInstance = createTrafficLight();
const initial: TStateId = statesDictionary.Red;
assert.equal(light.state, initial);
```
