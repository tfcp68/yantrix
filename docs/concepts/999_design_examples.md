---
title: Sample Designs
---

# Sample Designs

## Checkboxes

#### Basic Checkbox

```mermaid
stateDiagram-v2
	direction LR
	OFF --> ON: TOGGLE
	ON --> OFF: TOGGLE
	note left of OFF
		+Init
	end note
```

This checkbox starts in unchecked state and can be switched on and off by a single `Action`

#### Enabled/Disabled

```mermaid
stateDiagram-v2
	direction LR
	OFF --> ON: TOGGLE
	ON --> OFF: TOGGLE
	ON --> DISABLED_ON: DISABLE
	OFF --> DISABLED_OFF: DISABLE
	DISABLED_ON --> ON: ENABLE
	DISABLED_OFF --> OFF: ENABLE
	note left of OFF
		+Init
	end note
```

Since a checkbox can be disabled both with checkmark and without it, it requires two `State`s for disabled condition.

#### Direct assignment

```mermaid
stateDiagram-v2
	direction LR
	OFF --> ON: CHECK
	ON --> OFF: UNCHECK
	OFF --> ON: TOGGLE
	ON --> OFF: TOGGLE
	ON --> DISABLED_ON: DISABLE
	OFF --> DISABLED_OFF: DISABLE
	DISABLED_ON --> ON: ENABLE
	DISABLED_OFF --> OFF: ENABLE
	note left of OFF
		+Init
	end note
```

With two extra `Action`s it's now possible to set the desired `State` of a checkbox to a particular condition without prior knowledge of its current `State`. For instance, **CHECK** `Action` is guaranteed to bring the checkbox into **ON** `State`, unless it was disabled.

#### Overwriting disabled states

```mermaid
stateDiagram-v2
	direction LR
	OFF --> ON: CHECK
	ON --> OFF: UNCHECK
	OFF --> ON: TOGGLE
	ON --> OFF: TOGGLE
	ON --> DISABLED_ON: DISABLE
	OFF --> DISABLED_OFF: DISABLE
	DISABLED_ON --> ON: ENABLE
	DISABLED_ON --> DISABLED_OFF: UNCHECK
	DISABLED_OFF --> DISABLED_ON: CHECK
	DISABLED_OFF --> OFF: ENABLE
	note left of OFF
		+Init
	end note
```

The same `Action`s as above can be applied to disabled `State`s, allowing to change the value of checkbox without enabling it. However, not that **TOGGLE** `Action` will not work in disabled `State`s.

## Radio Group

```mermaid
stateDiagram-v2
	[*] --> FILL: RESET (options)
	FILL --> ENABLED: [-]
	ENABLED --> SELECTED: SELECT (index)
	SELECTED --> ENABLED: [-]
	ENABLED --> DISABLED: DISABLE
	DISABLED --> ENABLED: ENABLE
	ENABLED --> SELECTED: UNSET
	note left of ENABLED
		+Init
		#{options=[], selectedIndex=-1}
	end note
	note right of DISABLED
		#{options, selectedIndex}
	end note
	note left of FILL
		+ByPass
		#{options, selectedIndex} <= coalesce($options, #options), -1
	end note
	note right of SELECTED
		+ByPass
		#{options, selectedIndex} <= #options, $index=-1
	end note
```

Here we create an `FSM` that stores a list of options in its `Context` and allows to select one of them by dispathing a **SELECT** `Action`.

Here we also create a single **DISABLED** `State`, because we uphoisted the state of many controls rather than controlling a single one, as in [Checkbox](#checkboxes) example, allowing us to preserve the visible state of every radio option when being **DISABLED**.

Also, a special **UNSET** `Action`, that removes the selection: it works by _not_ passing a `Payload`, which triggers `$index = -1` fallback to [default value](../syntax/120_values_and_constants.html#default-values)

## Data Loader

The most notable example of a stateful control object in web programming is an asynchronous request, or, in general Javascript, a Promise type. The most basic variant of Mermaid representation of it is already a Yantrix code for an async call:
```mermaid
stateDiagram-v2
direction LR
Init-->Loading
Loading-->Ready
Loading-->Error
```

the more beautiful and _best-practice_ approach to it though would look like this:
```mermaid
stateDiagram-v2
direction LR
[*]-->Init:CALL
Init-->Loading: [-]
Loading-->Ready: SUCCESS
Loading-->Error: FAIL
note left of Init
+ByPass
end note
```

## Dropdown Control

```mermaid
stateDiagram-v2
	[*] --> INIT: RESET (optionsList)
	INIT --> CLOSED: [-]
	CLOSED --> OPEN: OPEN
	OPEN --> CLOSED: CLOSE
	OPEN --> SELECTED: SELECT (index)
	SELECTED --> CLOSED: [-]
	note left of CLOSED
		+Init
		#{ items = [], selectedIndex = -1 }
	end note
	note left of INIT
		+ByPass
		#{ items, selectedIndex } <= sort($optionsList = [], 'id'), 0
	end note
	note right of SELECTED
		+ByPass
		#{ items, selectedIndex } <= #items, $index
	end note
note left of [*]
#{ items, selectedIndex }
end note
```

-   `+Init` starts the dropdown in **CLOSED**. After **RESET** or **SELECT**, the `+ByPass` on **INIT** or **SELECTED** automatically returns it to **CLOSED** along the `[-]` edge.
-   The default note makes `items` and `selectedIndex` available in every state. **CLOSED** supplies their initial defaults, an empty list and `-1` for no selection.
-   **RESET** sorts the supplied options by `id` and sets `selectedIndex` to 0. **SELECT** keeps the list and stores the index supplied in its payload.

### Event integration

There's no big reason to create a `FSM` for merely a dropdown unless you want to connect it to the global `Event Stack` and build something bigger on Yantrix:

```mermaid
stateDiagram-v2
	[*] --> INIT: RESET (optionsList)
	INIT --> CLOSED: [-]
	CLOSED --> OPEN: OPEN
	OPEN --> CLOSED: CLOSE
	OPEN --> SELECTED: SELECT (index)
	SELECTED --> CLOSED: CLOSE
	note right of INIT
		+ByPass
		#{ items, selectedIndex } <= sort($optionsList = [], 'id'), 0
	end note
	note left of CLOSED
		+Init
		#{ items = [], selectedIndex = -1 }
		subscribe/openRequested OPEN
		emit/dropdownClose
	end note
	note left of SELECTED
		#{ items, selectedIndex } <= #items, $index
		emit/selected ($index) <= #{ selectedIndex }
		subscribe/selected CLOSE
	end note
	note right of OPEN
		emit/dropdownOpen
		subscribe/optionClicked SELECT ($index)
		subscribe/clickOutside CLOSE
	end note
note left of [*]
#{ items, selectedIndex }
end note
```

-   `subscribe/openRequested OPEN` dispatches **OPEN**, which opens a closed dropdown.
-   `subscribe/optionClicked SELECT ($index)` copies `index` from the event metadata into the **SELECT** payload. An open dropdown enters **SELECTED** and records the index.
-   `emit/selected ($index) <= #{selectedIndex}` publishes the selected index. The `subscribe/selected CLOSE` subscription dispatches **CLOSE** and returns the dropdown to **CLOSED**.
-   `subscribe/clickOutside CLOSE` also closes an open dropdown. **CLOSED** emits `dropdownClose` on entry, and **OPEN** emits `dropdownOpen`.

Subscriptions receive events in every state. Distinct event names let the UI send an open request and an option click independently.
