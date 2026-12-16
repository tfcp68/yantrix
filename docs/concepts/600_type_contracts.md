---
title: Type Contracts (Proposal)
---

# Type contracts

> **Design proposal.** The released generator does not yet accept `type/` declarations or the `contracts` configuration shown here. The proposal keeps both optional for existing untyped diagrams.

Suppose a B-tree accepts an `INSERT` `Action` and publishes either `KeyInserted` or `KeyExists`. Both `Events` carry the same fields. How can a subscriber tell which happened?

The name identifies the outcome. A contract describes the data that travels with it. Bind `tree_change` to both `Events` once, then use their names as usual. The same rule pairs each `State` with its `Context` and each `Action` with its `Payload`.

## How the pieces fit together

`codegen.yaml` defines **what a contract means**. The diagram specifies **where it applies**. A `Reducer`, subscription or emission determines **which values are present**.

```mermaid
flowchart TD
    Native["Native YAML or JSON"] --> Names["Named contracts"]
    Schemas["Protobuf, JSON Schema or OpenAPI"] --> Loader["Type loader"]
    Loader --> Names
    Direct["Existing dialect declarations"] -->|Reference by name| Names
    Direct -->|Copy supplied types| Output
    Names --> Bind["Resolve each binding"]
    Notes["Diagram notes and identifiers"] --> Bind
    Bind --> Pairs["Identifiers paired with data contracts"]
    Pairs --> Target["Check target conversions"]
    Target --> Output["Generated API and supplied declarations"]
```

A diagram can keep the name `insert_key` when its definition moves from YAML to a Protobuf message. Native and imported schemas share one set of field types. Source details such as integer width travel with each field so a target can warn about a conversion. Direct dialect declarations use the same name lookup and pass through unchanged.

## 1. Define the contracts

Put the following in `codegen.yaml`. The two diagrams appear in the [worked example](#worked-example).

```yaml
diagrams:
  - { file: ./btree.mermaid, name: BTree }
  - { file: ./flow.mermaid }
contracts:
  node_type:
    keys: List<Number>
    children: Collection<node_type>
  tree_snapshot:
    root: node_type
  tree_edit:
    root: node_type
    work: node_type
    path: List<Number>
    key: Number
  insert_key:
    key: Number
  tree_change:
    root: node_type
    key: Number
```

Each entry defines an `Object` with known field names. **Every field is optional.** A field declaration describes an assigned value. It neither creates the field nor supplies a default. In particular, `insert_key` alone cannot guarantee that an external caller sent a key.

`node_type.children` refers back to `node_type`. The generator collects all names before it follows field references, so forward references, self-references and mutual references work. A finite tree ends in leaves with empty `children`.

```yaml
root:
  keys: [2]
  children:
    - { keys: [1], children: [] }
    - { keys: [3, 4, 5], children: [] }
```

### Move the definitions to a file

Move the contents **under** `contracts` to `contracts.yaml`, starting at `node_type:`, and keep `diagrams` in place. Replace the whole inline block with one line.

```yaml
contracts: ./contracts.yaml
```

For JSON, set `contracts: ./contracts.json` and use the equivalent file below. The native import and export format is a single tree, without an extra `contracts` wrapper, a `yantrix:` prefix or links between native files.

```json
{
  "node_type": { "keys": "List<Number>", "children": "Collection<node_type>" },
  "tree_snapshot": { "root": "node_type" },
  "tree_edit": {
    "root": "node_type",
    "work": "node_type",
    "path": "List<Number>",
    "key": "Number"
  },
  "insert_key": { "key": "Number" },
  "tree_change": { "root": "node_type", "key": "Number" }
}
```

### Choose names

We recommend CamelCase for `States` and `Events` (`BeginInsert`, `KeyInserted`), CAPS for `Actions` (`INSERT`), and snake_case for contracts (`tree_edit`). The directive distinguishes a `State` from an `Event` even when they share a name. Capitalization is a convention, and the generator preserves the names you write.

**Standard type names are reserved.** When registering contract names, codegen rejects `Number`, `String`, `List`, `Tuple`, `Object`, `Collection`, `Binary` and `Function`. This check runs before field references resolve. It covers unused definitions and aliases for external types. A field named `Number` is legal because it lives inside a contract.

## 2. Bind names in the diagram

Write `type/<kind> <contract>:<target>` in a zero-level note on `[*]`. Add more targets after commas to share one contract. A single binding gives the named variant its data type.

```plaintext
note right of [*]
    type/state tree_snapshot:Ready
    type/state tree_edit:BeginInsert,GrowRoot,SplitChild,Descend
    type/state tree_change:Inserted,Duplicate
    type/action insert_key:INSERT
    type/event insert_key:InsertRequested
    type/event tree_change:KeyInserted,KeyExists
end note
```

| Directive | Where the binding applies | Example |
| --- | --- | --- |
| `type/state` | The named `State` in this `FSM` | `Ready` retains `tree_snapshot` as its `Context`. |
| `type/action` | Every use of that `Action` in this `FSM` | `INSERT` takes `insert_key` as its `Payload`. |
| `type/event` | The shared `Event` name across the supplied diagrams | `KeyInserted` and `KeyExists` have distinct identities and the same `tree_change` `Event Meta`. |

These six lines give **eleven bindings** across seven `States`, one `Action` and three `Events`. Numeric routing IDs play no part in this lookup.

For example, `subscribe/InsertRequested INSERT ($key)` takes `key` from the incoming `Event Meta` and puts it in the `Payload` of `INSERT`. Both sides use `insert_key`. The subscription performs the copy even when the two contracts are identical.

### Put the type on a node

A note on a concrete `State` can omit the target. For example, remove `BeginInsert` from the grouped list and add `type/state tree_edit` to its existing note.

```plaintext
note right of BeginInsert
    type/state tree_edit
    +ByPass
    #{root, work, path, key} <= #root, #root, [], $key
end note
```

This produces the same binding. The `Reducer` still initializes `work` with the committed root and saves the incoming key before automatic transitions receive an empty `Payload`. A note on `[*]` has no concrete host. An `Action` or `Event` also needs a target because a `State` alone cannot identify it.

### Use a wildcard or share declarations

- Replace **all three** `type/state` lines with `type/state tree_edit:*` to give every concrete `State` the wider contract. `Ready` still keeps only `root`. The wildcard excludes `[*]` and `Forks`.
- For `Actions` or `Events`, `*` selects the named targets of that kind in the diagram. Generated transition identifiers and `[-]` are excluded.
- To declare an `Event` in a sequence diagram, move its line into a note such as `Note over EventBus: type/event insert_key:InsertRequested`. Arrows reuse the name. The note applies independently of arrow order.
- A separate diagram containing only declarations can supply shared bindings without producing a named `FSM`. Use explicit names for shared `Events`.

Keep the declarations in notes. A second colon in a transition such as `Ready --> Check: INSERT(key):insert_key` breaks Mermaid state diagram parsing.

**Each target can be bound once.** A repeated reference is fine. A second declaration for the same kind, scope and name is an error, even for the same contract. For example, `type/state tree_edit:*` overlaps with `type/state tree_snapshot:Ready`. Use an explicit list for the other `States`. Declaration order gives no precedence.

## 3. Choose a contract source

The proposal includes native YAML and JSON out of the box. External schemas use the proposed `@yantrix/type-loaders` package. A YAML file can also contain an OpenAPI document, so the file extension alone cannot identify the format.

| Source | What you supply for `insert_key` | What codegen uses |
| --- | --- | --- |
| Native YAML or JSON | A field tree such as `{ key: Number }` | Named fields and references. The same tree can be exported. |
| Protobuf | A message such as `tree.v1.InsertKey` | Message fields, nested or repeated values, numeric limits and field presence. |
| JSON Schema | A schema such as `#/$defs/InsertKey` | Declared properties and referenced schemas. Constraints can inform validation. |
| OpenAPI | A schema such as `#/components/schemas/InsertKey` | The selected component and its references. The operation and HTTP envelope stay outside the binding. |
| Direct dialect, for example TypeScript | An existing exported type such as `InsertKey` and its supplied contract maps | Include the supplied declarations and maps unchanged in the output bundle. The consumer's build checks their compatibility. |

For an external source, use the internal contract name as the key and the source reference as the value. The following are **alternative** entries for `insert_key` in the same `contracts` tree. The reference spelling is illustrative. All other entries and all diagram bindings stay in place.

```yaml
insert_key: 'protobuf:./tree.proto#tree.v1.InsertKey'
```

```yaml
insert_key: 'json-schema:./tree.schema.json#/$defs/InsertKey'
```

```yaml
insert_key: 'openapi:./tree.openapi.yaml#/components/schemas/InsertKey'
```

```yaml
insert_key: 'typescript:./tree.types.ts#InsertKey'
```

The direct route is useful when your application already owns its types. You remain responsible for their correctness. A successful build alone cannot validate incoming data or make a TypeScript declaration portable to another dialect.

## 4. Check what survives a conversion

| Input | Meaning in the diagram | What to watch for |
| --- | --- | --- |
| Integer or floating-point field | `Number` | Width and signedness stay available to codegen. JavaScript uses a floating-point `number`. |
| Text | `String` | Named choices can use a `Tuple` of strings, lookup `Constants` or a keyed `Object`. A generated discriminator does not add an `Enum` primitive. |
| Repeated values of one type | `List<T>`, or `Collection<T>` for homogeneous `Objects` | Order matters. Each element of `node_type.keys` is a number. Each element of `node_type.children` is another node. |
| Positional values of different types | `Tuple` | Each position has its own meaning, even if the target uses the same representation as a `List`. |
| Record or message | Named `Object` | Known fields can have different types. A set of string keys indexing values of one shape is a keyed collection. An open-ended map cannot silently become a fixed record. |
| Condition | `Binary` | Booleans retain their value. A finite number is true at or above `0.5`. An unassigned condition is false. Evaluating the condition leaves the stored number intact. |
| Missing or unassigned value | `Null` in diagram evaluation | Each dialect represents absence in its own way. `Null` is a value, never a field type. |

`Function` describes callables passed to other [`Functions`](../syntax/140_functions.html). Its use in an expression does not imply a serializable field type.

### Precision, presence and defaults

Suppose `tree.proto` declares this message.

```protobuf
syntax = "proto3";
package tree.v1;

message InsertKey {
  optional uint64 key = 1;
}
```

- **Precision.** Projecting `insert_key.key` to JavaScript `number` produces a codegen warning. Adjacent keys `9007199254740992` and `9007199254740993` can become equal. The B-tree could report `KeyExists` for a new key. Check the [safe integer range](https://tc39.es/ecma262/multipage/numbers-and-dates.html#sec-number.max_safe_integer) before choosing this mapping.
- **Presence.** Protobuf `optional` lets a reader distinguish a missing key from an explicit `0`. With [implicit presence](https://protobuf.dev/programming-guides/field_presence/), the reader can lose that distinction. A contract cannot recover it. The native tree needs no `optional` flag.
- **Defaults.** In a `Reducer` using `$key = 10`, an absent or unassigned key yields `10` and an explicit `0` stays `0`. An imported [schema default](https://json-schema.org/understanding-json-schema/reference/annotations) of `99` changes neither result. The B-tree below instead checks the supplied key with `usableKey`.

See [default values](../syntax/120_values_and_constants.html#default-values) for fallback order and [`Binary` conditions](../syntax/120_values_and_constants.html#binary) for the full input domain.

### Errors, warnings and validation

| Situation | Expected result |
| --- | --- |
| Standard type redefined, unknown contract, unknown field type or unknown diagram target | Stop codegen and identify the offending declaration or reference. |
| Two declarations bind the same target, including overlaps across notes or diagrams | Stop codegen and report both source locations. |
| Lossy or unsupported value conversion | Warn during codegen with the contract, field, source type, target dialect and limitation. |
| An external constraint such as `required` or `minimum` | A validator can enforce it when invoked. It does not initialize fields or change a `Reducer`. |

Where a source provides validation rules, codegen can export contract-aware `isValid…` checks and use the existing `validateContext`, `validateActionPayload` and `validateEventMeta` hooks. Validate untrusted input at the application boundary. Binding a contract alone does not check every value arriving from outside the `FSM`.

## Worked example

The `BTree` `FSM` controls insertion into a B-tree of minimum degree two. A full node has three keys. `root` keeps the last committed tree while `work` holds tentative changes. `path` contains zero-based child indexes. The injected [`Functions`](../syntax/140_functions.html) perform individual tree operations.

<details>
<summary>btree.mermaid · complete insertion controller</summary>

```plaintext
stateDiagram-v2
    [*] --> Ready
    state valid <<choice>>
    state capacity <<choice>>
    state probe <<choice>>

    Ready --> valid: INSERT(key)
    valid --> BeginInsert: usableKey($key)
    valid --> Ready
    BeginInsert --> capacity: [-]
    capacity --> GrowRoot: rootFull(#work)
    capacity --> probe
    GrowRoot --> probe: [-]
    probe --> Duplicate: hasKeyAt(#work,#path,#key)
    probe --> Inserted: leafAt(#work,#path)
    probe --> SplitChild: childFull(#work,#path,#key)
    probe --> Descend
    SplitChild --> probe: [-]
    Descend --> probe: [-]
    Inserted --> Ready: [-]
    Duplicate --> Ready: [-]

    note right of [*]
        type/state tree_snapshot:Ready
        type/state tree_edit:BeginInsert,GrowRoot,SplitChild,Descend
        type/state tree_change:Inserted,Duplicate
        type/action insert_key:INSERT
        type/event insert_key:InsertRequested
        type/event tree_change:KeyInserted,KeyExists
        inject/emptyNode
        inject/usableKey
        inject/rootFull
        inject/splitRoot
        inject/hasKeyAt
        inject/leafAt
        inject/childFull
        inject/splitChild
        inject/childPath
        inject/insertLeaf
    end note
    note right of Ready
        +Init
        #{root} <= #root = emptyNode()
        subscribe/InsertRequested INSERT ($key)
    end note
    note right of BeginInsert
        +ByPass
        #{root, work, path, key} <= #root, #root, [], $key
    end note
    note right of GrowRoot
        +ByPass
        #{root, work, path, key} <= #root, splitRoot(#work), #path, #key
    end note
    note right of SplitChild
        +ByPass
        #{root, work, path, key} <= #root, splitChild(#work,#path,#key), #path, #key
    end note
    note right of Descend
        +ByPass
        #{root, work, path, key} <= #root, #work, childPath(#work,#path,#key), #key
    end note
    note right of Inserted
        +ByPass
        #{root, key} <= insertLeaf(#work,#path,#key), #key
        emit/KeyInserted (#root, #key)
    end note
    note right of Duplicate
        +ByPass
        #{root, key}
        emit/KeyExists (#root, #key)
    end note
```

`emptyNode` creates an empty leaf. `usableKey` accepts finite numbers including zero. `rootFull` and `childFull` test capacity. `splitRoot` and `splitChild` promote a median key, copying the affected path. `hasKeyAt` checks the current node, `leafAt` tests for a leaf and `childPath` appends the chosen child index. `insertLeaf` returns a tree with the key inserted in sorted order. These helpers leave the original tree intact.

</details>

<details>
<summary>flow.mermaid · the same three shared <code>Events</code></summary>

```mermaid
sequenceDiagram
    participant UI as Source UI
    participant EventBus
    participant BTree
    participant View as Destination View
    UI->>EventBus: InsertRequested
    EventBus->>BTree: InsertRequested
    alt New key
        BTree->>EventBus: KeyInserted
        EventBus->>View: KeyInserted
    else Duplicate key
        BTree->>EventBus: KeyExists
        EventBus->>View: KeyExists
    end
```

</details>

Start with the snapshot above. The right child holds `[3, 4, 5]`. Run these requests in order.

| Request | What the diagram does | Observable result |
| --- | --- | --- |
| `InsertRequested` with `{ key: 4 }` | `INSERT` reaches `SplitChild`. Splitting promotes `4`. Checking the parent again finds a duplicate. | `KeyExists` carries `key: 4` and the original tree with root `[2]`. The tentative split is discarded. |
| `InsertRequested` with `{ key: 6 }` | After the split, `Descend` selects child index `2`. `Inserted` commits the new tree. | `KeyInserted` carries `key: 6`, root `[2, 4]` and children `[1]`, `[3]` and `[5, 6]`. |
| `INSERT` with no key | `usableKey` rejects the input. | The `FSM` stays in `Ready` with the same tree and emits no result. |

After each request, `Ready` retains only `root`. Moving the bindings between grouped and local notes must leave these results unchanged.
