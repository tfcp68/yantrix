---
title: Pure Dialects API
---

# Pure Dialects API

This page covers the generated API for `pure-javascript` and `pure-typescript` dialects.
These dialects emit self-contained output with no `@yantrix/core` or `@yantrix/automata` import in the generated file.
The `javascript` and `typescript` class-based API is documented in [Javascript API](150_JSAPI.html).
The `python` dialect API is documented in [Python API](170_pythonAPI.html).

## Behavioral parity

Parity with class-based TypeScript applies to the observable behavior of the generated `FSM`.
Given the same diagram and the same sequence of `Actions` and `Events`, the committed `State`, local `Context`, and emitted `Events` should agree across all three targets.

---

## `generateAutomataFiles`

Multi-file dialects (`pure-javascript`, `pure-typescript`) require `generateAutomataFiles` instead of `generateAutomataFromStateDiagram`, because they emit more than one file.

```typescript
import { generateAutomataFiles } from '@yantrix/codegen';

const files: Record<string, string> = await generateAutomataFiles(diagram, {
  outLang: 'pure-javascript',
  className: 'TrafficLight',
});

// files = {
//   'TrafficLight.js': '...',   // automata + runtime, single self-contained file
// }
```

For `pure-typescript`:

```typescript
const files = await generateAutomataFiles(diagram, {
  outLang: 'pure-typescript',
  className: 'Counter',
});

// files = {
//   'Counter.js':   '...',  // runtime + automata logic
//   'Counter.d.ts': '...',  // TypeScript declarations
// }
```

Single-file output (all other dialects) can still use `generateAutomataFromStateDiagram`, which returns a `string`.

---

## Pure JavaScript / Pure TypeScript

### Module exports

Every generated file exports the following at module level:

```javascript
// Numeric id lookup
export const statesDictionary: Record<string, number>
export const actionsDictionary: Record<string, number>
export const eventDictionary: Record<string, number>

// Reverse (id -> name) maps
export const statesMap: Record<string, string>
export const actionsMap: Record<string, string>

// Function registry (Map-based, no class dependency)
export const functionDictionary: { get, register, call, has }

// Helpers
export function getState(name: string): number
export function getAction(name: string): number
export function createAction(name: string, payload: object | null): { action: number; payload: object | null }
export function hasState(instance: TFSMInstance, name: string): boolean

// Event bus factory
export function createEventBus(id: string, fsms: Record<string, () => TFSMInstance>):
  [TEventBus, Record<string, TFSMInstance>, () => void]

// Per-automata event adapter factory (pre-wired with the diagram's listeners/emitters)
export function create<ClassName>EventAdapter(): TEventAdapter
```

The factory function is also the default export:

```javascript
export default createClassName;
export function createClassName(): TFSMInstance
```

### Factory instance (`TFSMInstance`)

The factory returns a plain closure object (not a class instance):

```javascript
import { createTrafficLight, statesDictionary, actionsDictionary } from './TrafficLight.js';

const fsm = createTrafficLight();

fsm.state          // current state id (number, read-only)
fsm.lastAction     // last dispatched action id, or null
fsm.currentCycle   // current cycle (number)

fsm.getContext()   // { state: number, context: Record<string, unknown> }
fsm.dispatch({ action: actionsDictionary.Switch, payload: {} })
   // returns { state, context }; updates fsm.state
```

### Lifecycle

A new `FSM` runs its initial `Reducer` once at cycle 1. Construction publishes no `Events`.
`disable()` preserves queued `Actions` and `disable(true)` discards them. Calling `resume()` while disabled preserves the queue.
After `enable()`, the next `resume()` or unpaused dispatch replays it.

When an `FSM` is paused or disabled, `dispatch()` returns the installed `State` and `Context`.
Paused `Actions` run their `Reducers` on replay. An unpaused, disabled `FSM` discards new `Actions`.

The cycle starts at 1. An enabled, unpaused dispatch of a declared `Action` advances it once, even when the `Action`
has no transition. Replaying a queue through `resume()` leaves the cycle unchanged.

```javascript
fsm.pause()        // queues future dispatches instead of processing them
fsm.resume()       // replays the queue when enabled
fsm.disable()      // preserves the queue
fsm.enable()       // re-enables dispatch processing
fsm.destroy()
```

`destroy()` clears this `FSM`'s queued `Actions`, disconnects its emission listeners, and removes all listeners and emitters from its `Event Adapter`.

### `Event Adapter`

Each `FSM` has its own `Event Adapter`, built by `create<ClassName>EventAdapter()` from the subscriptions and emissions
declared in the diagram. After an `Action` commits a transition, the `Event Adapter` builds its outgoing `Events` from
the committed `State` and `Context`. This includes explicit self-transitions. Queued `Actions` publish when they are
replayed. Call `cleanup()` to disconnect the `FSMs` from the `Event Bus`.

Independently generated machines loaded in the same JavaScript realm share an ID for each `Event` name.
Use the exporting module's `eventDictionary` to dispatch an `Event`.
When two `Event` names have the same generated hash, the IDs assigned to them depend on module load order.
When persisting `Events` from `getEventStack()` or sending them to another process, store or transmit their names.
Resolve each name against the destination's `eventDictionary` before dispatch.

```javascript
import { createReceiver, eventDictionary as receiverEvents } from './Receiver.js';
import { createEventBus, createSender, eventDictionary as senderEvents } from './Sender.js';

const [bus, , cleanup] = createEventBus('app', { sender: createSender, receiver: createReceiver });
bus.dispatch({ event: receiverEvents.BB, meta: {} });
bus.dispatch({ event: senderEvents.Aa, meta: { member: 'A' } });
cleanup();
```

### Pure TypeScript declarations

`pure-typescript` output includes a `.d.ts` file alongside the `.js` file.
The declarations expose typed versions of all module exports and the factory function:

```typescript
import type { createTrafficLight, TTrafficLightInstance } from './TrafficLight.js';

const fsm: TTrafficLightInstance = createTrafficLight();
```

State and action literal types are derived directly from the dictionaries:

```typescript
type TStateId = (typeof statesDictionary)[keyof typeof statesDictionary]
type TActionId = (typeof actionsDictionary)[keyof typeof actionsDictionary]
```
