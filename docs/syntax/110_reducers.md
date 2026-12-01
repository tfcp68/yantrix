---
title: Reducers
---

# Reducers

Reducers are a subset of [fold functions](<https://en.wikipedia.org/wiki/Fold_(higher-order_function)>) with the signature `(previousState, action) -> newState`.

Most importantly, reducers are [pure functions](https://en.wikipedia.org/wiki/Pure_function). That means the updated
data state is dependent solely on the current `State` and whatever data is carried with `Action`

All `Reducers` are called within `FSM`s, that are generated with code from Yantrix diagrams, and are the essence of the framework and the most important concept to conceive for using Yantrix. They are the carrier of application logic, delivered in tiny bundles, each attached to a certain `State` of the finite state machine. They are defined in a `note` block attached to a certain `State`, and are actually invoked right before the `FSM` transitions to that `State`. Reducers are run in the same order they are mentioned.

## Directive

A reducer starts with `#{...}`. The following alternatives set `newState` from the previous `Context` or the incoming `Payload`, respectively.

```
#{ newState } <= #previousState
```

```
#{ newState } <= $actionPayload
```

Here, `{}` braces group `#` operation, which is a reference to the `State` attribute, usually called a `Context`, while `$` operation is referencing an `Action` meta information, usually called a `Payload`.

Because the result of `Reducer` is new `State` and `Context`, braces on the left side of assignment are not technically referencing anything. However, for the sake of simplicity they allow to not specify a reference symbol for every listed property explicitly, implying all of them only reference `Context` properties.

The `Context` operation is bound to a `State` and is applied when the `FSM` transitions to that `State`. The rules of transitions are defined on higher level of syntax and are processed before `Reducers` are actually calculated.

For more info, see [Data Objects](100_data_objects.md)

## Functions and Expressions

Every `Reducer` can reference any number of variable names on both left and right side of `Reducer`. All required properties are added to the `Context` dynamically, if needed. But each key can be listed only once.

The reducer maps source values to target properties in order. With two source values, only the first two targets receive assignments.

```
#{ property1, property2, property3 } <= #property2, #property3
```

For an incoming context of `{ property1: 11, property2: 22, property3: 33 }`, the new context is
`{ property1: 22, property2: 33, property3: 33 }`. The unpaired target `property3` keeps its previous value.
If the incoming context has no `property3`, the new context includes it with `Null` (`null` in class and pure
JavaScript/TypeScript, `None` in Python).

With an explicit `<=`, a target default applies when its paired source evaluates to `Null`. Writing the third target
above as `property3 = 4` still leaves it unpaired, so it keeps the incoming value,
including a previous `Null`. To use 4 for a missing or `Null` value, supply a third source, `#property3 = 4`.

With three sources, every target is paired:

```
#{ property1, property2, property3 } <= $payloadA, $payloadB, $payloadC
```

The shorthand `#{property3 = 4}` reads the incoming `property3` itself. It is equivalent to
`#{property3} <= #property3 = 4` and preserves an incoming 0.

The following example is intentionally invalid. It supplies three values for two target properties.

```
#{ property1, property2 } <= $payloadA, $payloadB, $payloadC
```

Reducers can compose functions and read from both `Context` and `Payload`.

```
#{ foo } <= add(#foo, round($delta))
#{ accumulatedValue } <= add(#accumulatedValue = 0, $payloadValueA, $payloadValueB)
```

For more info, see [Expressions](130_expressions.html) and [`Functions`](140_functions.html)

## Referencing inside Expressions

There's a `#{}` dereferencing construction in a reducer, and it's on the left side of `<=` assignment, because
the `Reducer` is supposed to return `Context` properties. However, `Context` and `Payload` properties can be referenced
in any expressions using symbols:

-   `#prop` dereferences a `Context` property named `prop`
-   `$prop2` dereferences a `Payload` property named `prop2`
-   `%%value` dereferences a build-time [Constant](120_values_and_constants.md) named `value`

```
#{ bar, jazz } <= sum($payloadA), coalesce(#jazz, $payloadB)
#{ value } <= lookup(#accumulatedValue, $payloadB)
```
