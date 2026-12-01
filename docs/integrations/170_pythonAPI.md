---
title: Python API
---

# Python API

This page covers the generated API for the `python` dialect.
The `python` dialect emits a self-contained `.py` file with no external package dependencies -
only the Python standard library (`math`, `random`, `typing`) is used.

The `javascript` and `typescript` class-based API is documented in [Javascript API](150_JSAPI.html).
The `pure-javascript` and `pure-typescript` functional API is documented in [Pure Dialects API](160_pureAPI.html).

---

## Naming conventions

Python output uses `snake_case` throughout. The `className` option is converted automatically:
`TrafficLight` becomes `traffic_light`.

```python
from traffic_light_generated import (
    create_traffic_light,
    states_dictionary,
    actions_dictionary,
)
```

---

## Module-level names

```python
states_dictionary   # dict[str, int]  - state name -> numeric id
actions_dictionary  # dict[str, int]  - action name -> numeric id
event_dictionary    # dict[str, int]  - event name -> numeric id

states_map          # dict[str, str]  - numeric id -> name
actions_map         # dict[str, str]

function_dictionary # dict[str, callable] - built-in + user-defined functions

def get_state(name: str) -> int: ...
def get_action(name: str) -> int: ...
def create_action(name: str, payload: dict | None) -> dict: ...
def has_state(instance: dict, name: str) -> bool: ...
def create_event_bus(bus_id: str, factories: dict[str, callable]) -> tuple: ...
```

---

## Factory and instance

The factory function returns a plain dict of callables (closure-based, no class):

```python
fsm = create_traffic_light()

fsm['state']()           # current state id (int)
fsm['last_action']()     # last dispatched action id, or None
fsm['current_cycle']()   # current cycle (int)
fsm['event_adapter']     # _EventAdapter instance (or None if no events in diagram)

fsm['get_context']()     # {'state': int, 'context': dict}

fsm['dispatch']({
    'action': actions_dictionary['Switch'],
    'payload': {},
})
# returns {'state': int, 'context': dict}; updates internal state
```

### Lifecycle

A new `FSM` runs its initial `Reducer` once at cycle 1. Construction publishes no `Events`.
`disable()` preserves queued `Actions` and `disable(True)` discards them. Calling `resume()` while disabled preserves the queue.
After `enable()`, the next `resume()` or unpaused dispatch replays it.

When an `FSM` is paused or disabled, `dispatch()` returns the installed `State` and `Context`.
Paused `Actions` run their `Reducers` on replay. An unpaused, disabled `FSM` discards new `Actions`.

The cycle starts at 1. An enabled, unpaused dispatch of a declared `Action` advances it once, even when the `Action`
has no transition. Replaying a queue through `resume()` leaves the cycle unchanged.

```python
fsm['pause']()           # queues future dispatches
fsm['resume']()          # replays the queue when enabled
fsm['disable']()         # preserves the queue
fsm['enable']()          # re-enables dispatch processing
fsm['destroy']()
```

`destroy()` clears this `FSM`'s queued `Actions`, disconnects its emission listeners, and removes all listeners and emitters from its `Event Adapter`.

---

## `Event Bus`

Multiple `FSMs` can share an `Event Bus` for reactive wiring. Each factory that uses
`subscribe/` or `emit/` notes in its diagram will have a wired `event_adapter` in its
instance dict. `create_event_bus()` connects those `FSMs` to a shared `_EventBus`.

After an `Action` commits a transition, the `Event Adapter` builds its outgoing `Events` from the committed `State`
and `Context`. This includes explicit self-transitions. Queued `Actions` publish when they are replayed.
Call `cleanup()` to disconnect the `FSMs` from the `Event Bus`.

```python
from automata_a_generated import create_automata_a, create_event_bus, event_dictionary
from automata_b_generated import create_automata_b

bus, automatas, cleanup = create_event_bus('my_bus', {
    'a': create_automata_a,
    'b': create_automata_b,
})

# Dispatch an event to the bus; all subscribed automata react
bus.dispatch({'event': event_dictionary['SomeName'], 'meta': {'value': 42}})

# Tear down subscriptions when done
cleanup()
```

`create_event_bus(bus_id, factories)` returns `(bus, automatas, cleanup)`:

- `bus` - `_EventBus` instance; call `bus.dispatch(...)` to inject `Events`
- `automatas` - `dict[str, instance_dict]` of created `FSM` instances
- `cleanup()` - unsubscribes all handlers

The generated Python `Event Bus` delivers pending `Events` in FIFO order by default.
Use `--eventBusOrder lifo` when generating the module to deliver the newest
pending `Event` first. All `FSMs` connected to that `Event Bus` share its order.

### Diagram syntax

Use standard Yantrix note syntax to wire `Events`:

```text
note left of StateA
  subscribe/EventName ActionName
end note

note left of StateB
  emit/EventName
end note
```

The `emit/EventName` note maps `StateB` to an `Event` named `EventName`. Each `FSM` with
the subscription shown dispatches the `Action` named `ActionName` when it receives that `Event`.

---

## Shared Data Model and Effects

`ModelStore` holds an application snapshot. `EffectScheduler` applies a batch of `Events` to that snapshot.
The application registers its own `Effect Matrices`, enqueues the events, and calls `flush()` at the batch boundary.
The example imports the runtime from a generated file named `warehouse_generated.py` and uses a hand-assigned event
ID. For an event declared in a diagram, use its ID from `event_dictionary`.

```python
from warehouse_generated import EffectScheduler, ModelStore

STOCK_RECEIVED = 1
store = ModelStore({'stock': 0, 'balances': []})
scheduler = EffectScheduler(store)

def receive(event, model):
    return {**model, 'stock': model['stock'] + event['meta']['units']}

def record_balance(event, model):
    return {**model, 'balances': [*model['balances'], model['stock']]}

scheduler.add_matrix({STOCK_RECEIVED: [receive]})
scheduler.add_matrix({STOCK_RECEIVED: [record_balance]})
commits = []
unsubscribe = store.subscribe(lambda current, previous: commits.append(current['stock']))

scheduler.enqueue({'event': STOCK_RECEIVED, 'meta': {'units': 2}})
scheduler.enqueue({'event': STOCK_RECEIVED, 'meta': {'units': 3}})
assert store.get()['stock'] == 0
result = scheduler.flush()
assert result['processed_events'] == 2 and result['applied_effects'] == 4
assert store.get() == {'stock': 5, 'balances': [2, 5]}
assert commits == [5]
unsubscribe()
```

Events run in enqueue order. For each event, matching matrices run in registration order and their effects run in
list order. Each effect receives the previous effect's result. Treat that snapshot as read-only, including nested
values. Return the same object for a no-op, or return a replacement dict or list for a change.
`store.commit(model)` uses the same identity check. A new but equal object still notifies subscribers.

`scheduler.pending_count` counts waiting events, and `clear()` discards them. The cancellation function returned
by `add_matrix()` unregisters that matrix. Events enqueued and registrations changed during a flush take effect
in the next batch.

If an effect raises or returns an invalid model, `flush()` consumes that batch and keeps the previous snapshot.
New events can be enqueued and flushed immediately. Subscriber failures happen after the store installs a
replacement. The store calls every subscriber with `(current, previous)` in registration order. If any raise,
`commit()` or the enclosing `flush()` raises `ModelSubscriberError`. Its `errors` tuple holds the exceptions in
that order. The committed model remains available through `get()`.

---

## Inject functions

User-defined functions can be injected via a `.py` file path passed as `functionFilePath`.
The file is included verbatim in the generated output after the built-in `function_dictionary`.

The inject file must assign callables into `function_dictionary`:

```python
# my_functions.py
function_dictionary['triple'] = lambda x: function_dictionary['mult'](x, 3)
function_dictionary['clamp'] = lambda x, lo, hi: max(lo, min(hi, x))
```

Usage:

```typescript
import { generateAutomataFromStateDiagram } from '@yantrix/codegen';

const code = await generateAutomataFromStateDiagram(diagram, {
  outLang: 'python',
  className: 'TrafficLight',
  functionFilePath: './my_functions.py',
});
```

Injected functions can reference other entries in `function_dictionary`, including built-ins.
The inject file is executed in module scope so it can also define helper `def` functions
before assigning them into `function_dictionary`.

---

## Built-in functions

The generated file includes only the built-in functions actually referenced in the diagram.
All built-ins are pure Python - no external packages required.

---

## Dependencies

Generated Python code has no external dependencies. Only the Python standard library
(`math`, `random`, `typing`) is used in the generated file.
