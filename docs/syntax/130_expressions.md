---
title: Expressions
---

# Expressions

`Expressions` are function chains applied to particular values, most often during transitions. Expressions can include [Transformers](160_transformers.html) and [Predicates](150_predicates.html), and are generally nested
function calls around some property key, so `Expression` is either a `<PROPERTY_NAME>`,
a `<FUNC_OPERATOR>(<PROPERTY_NAME>[,<CONSTANT_ARGS>...])` or a `<FUNC_OPERATOR>(<FUNC_OPERATOR>)`, i.e.

-   `#index` reads the `index` key from the state context
-   `add(#index, 2)` adds 2 to the numeric context value
-   `round(add(#index, 2))` rounds the result

## Bound Property

A property reference identifies its source: `#index` reads `Context`, `$index` reads the incoming `Payload`, and `%%index` reads a build-time constant. A context or payload reference can supply a default, as in `#index = 0`.

## Recursion

Using recursion is allowed, however, maximum depth of stack in any `Expression` is 8. This limitation is intentional,
forcing you to explicitly define complex composition of functions as a new function.

## Multiple properties

Each function argument can read a different property and use its own default. For example, `add(#index = 0, $step = 1)` adds the incoming step to the current index.

## Functions without arguments

A function with no arguments can provide a value without reading any property. For example, `_currentCycle()` returns the machine's cycle, and `isEven(_currentCycle())` tests whether that cycle is even.
