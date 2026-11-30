# 07 - Infinite Constellations

Infinite Constellations is a two-player game on an endless board. A command `Source` sends `Events` to a generated `FSM`. Its `Effects` update the `Data Model`, a `Destination` renders it, and a `Sync Loop` saves it to `Storage`.

Aurora and Umbra place stars on a sparse board. A contiguous line of at least five stars scores one point per axis, clears every star in the completed lines and awards the same number of Nova charges. Nova spends one charge to remove an adjacent opponent star. There is no board boundary and no final winning state.

## Run

```sh
# from the repository root
pnpm install
pnpm --filter 07-infinite-constellations dev
```

Before generating the diagram, the example builds missing workspace dependencies for `@yantrix/cli`, `@yantrix/core`, and `@yantrix/storage`. A compilation error in a workspace dependency is reported directly instead of surfacing later as a missing `dist/index.js` in Vite.

Production build and verification:

```sh
pnpm --filter 07-infinite-constellations test
pnpm --filter 07-infinite-constellations lint
pnpm --filter 07-infinite-constellations build
```

The browser UI renders a 15x15 window over the infinite coordinate space. Use the arrows, mouse wheel, middle-button drag, Shift+arrow keys or the X/Y center fields to navigate. The board itself remains a sparse `Record<"x:y", Player>` and supports negative and large safe-integer coordinates.

## Runtime path

One click takes this route:

```text
GameView
  -> GameCommandSource
  -> CoreLoop.tick()
  -> generated FSM action
  -> generated emitted Effect Event
  -> generated Effect Matrix
  -> Model Predicate + composed Model Transformers
  -> one ModelStore commit
  -> render Destination + asynchronous StorageSyncLoop
```

The external `placeRequested`, `novaRequested` and `resetRequested` `Events` never update the model. The generated `FSM` emits `stonePlaced`, `novaCast` or `gameReset` after its transition; only these `Events` select `Effects`. The render `Destination` is bound to these business `Effect` `Events` instead of the wildcard so unrelated technical `Events` cannot cause duplicate renders.

## Core modules and their documentation

| Module used here | Role in the example | Framework documentation |
| --- | --- | --- |
| `Data Model` | JSON-safe global game snapshot; no methods or persistence API | [Architecture](https://tfcp68.github.io/yantrix/concepts/100_architecture.html), [Data Flow](https://tfcp68.github.io/yantrix/concepts/400_data_flow.html) |
| `ModelStore` | Owns the in-memory snapshot and makes atomic commits observable | [Core Runtime API](https://tfcp68.github.io/yantrix/integrations/180_core_runtime.html#data-model-modelstore-and-storage) |
| `Effects` and `EffectScheduler` | Apply pure game rules in a deterministic batch with at most one commit | [`Side Effects`](https://tfcp68.github.io/yantrix/syntax/300_side_effects.html), [`Effect` batch contract](https://tfcp68.github.io/yantrix/integrations/180_core_runtime.html#effect-batch-contract) |
| `Model Predicates` and `Model Transformers` | Reject invalid commands and compose placement, scoring and turn rotation | [Transformers](https://tfcp68.github.io/yantrix/syntax/160_transformers.html), [Core Runtime API](https://tfcp68.github.io/yantrix/integrations/180_core_runtime.html) |
| generated `AutomataSlice` | Packages the generated `FSM` and `Effect Matrix` for one `registerSlice()` call | [`Slice`](https://tfcp68.github.io/yantrix/integrations/180_core_runtime.html#slice) |
| `CoreLoop` and `whenIdle()` | Connect the `Source`, `FSM`, `Effects` and post-commit `Destination`; provide a deterministic test boundary | [`CoreLoop.whenIdle()`](https://tfcp68.github.io/yantrix/integrations/180_core_runtime.html#coreloop-whenidle) |
| `Source` | Turns browser/test commands into `Event Bus` `Events`; drained explicitly by `tick()` | [`Event Model`](https://tfcp68.github.io/yantrix/concepts/300_event_model.html) |
| `Destination` | Renders only after a successful model-changing `Effect` batch | [Data Flow](https://tfcp68.github.io/yantrix/concepts/400_data_flow.html) |
| `Storage` adapters | Versioned LocalStorage in the browser; InMemory fallback in tests/SSR | [Persistent Todo](https://tfcp68.github.io/yantrix/examples/1000_todo.html) |
| `hydrateModel` / `StorageSyncLoop` | Hydrate before store creation; debounce and coalesce committed snapshots afterwards | [Application lifecycle](https://tfcp68.github.io/yantrix/integrations/180_core_runtime.html#application-lifecycle) |
| TypeScript/JavaScript codegen | Generate equivalent `Slice` and `Effect Matrix` artifacts from one Mermaid diagram | [JavaScript API](https://tfcp68.github.io/yantrix/integrations/150_JSAPI.html) |

## Persistence lifecycle

1. Create a versioned `Storage` adapter.
2. Call `hydrateModel()` with a v2 snapshot binding.
3. Create `ModelStore`, `EffectScheduler` and `CoreLoop` from the hydrated model.
4. Register the generated `Slice`, command `Source` and render `Destination`.
5. Start `CoreLoop` and then `StorageSyncLoop`.
6. A cached `pagehide` flushes the save and `pageshow` restarts syncing. On permanent unload, stop accepting commands, drain the command `Source` with repeated `loop.tick()` calls, and await `loop.whenIdle()` for pending `Effects` to finish. Unregister the command `Source` and `Slice`, stop the `Main Loop`, and await `persistence.stop(true)` to flush the final snapshot.

The included v1 fixture migrates `{ cells: [...] }` to the v2 sparse-board representation. Hydration and save failures are displayed but do not stop gameplay or roll back successful model commits.

## Project map

- [`src/diagrams/InfiniteConstellations.mermaid`](src/diagrams/InfiniteConstellations.mermaid) - source `FSM` and `Side Effects` declarations.
- [`src/generated/`](src/generated/) - TypeScript runtime artifact and JavaScript parity artifact; generated, never hand-edited.
- [`src/domain/gameModel.ts`](src/domain/gameModel.ts) - serializable model, local line scan, placement/Nova rules and v1 migration.
- [`src/domain/modelTransformers.ts`](src/domain/modelTransformers.ts) - `Model Predicates` and composed `Model Transformers` injected into the generated `Slice`.
- [`src/runtime/createGameApplication.ts`](src/runtime/createGameApplication.ts) - composition root and lifecycle.
- [`src/runtime/GameCommandSource.ts`](src/runtime/GameCommandSource.ts) - shared browser/test `Source`.
- [`src/runtime/storage.ts`](src/runtime/storage.ts) - versioned LocalStorage/InMemory setup.
- [`src/ui/GameView.ts`](src/ui/GameView.ts) - model-driven, virtualized DOM renderer.
- [`DX_AUDIT.md`](DX_AUDIT.md) - API friction and framework follow-ups discovered while building the example.

## Tests

The test suite covers domain rules, reference-preserving no-ops, local rather than full-board line scanning, one commit per `Effect` batch, the complete runtime path, `Destination` suppression on no-op, v1 migration, debounce/coalescing, reload, hydration/save failure isolation and TypeScript/JavaScript codegen parity.
