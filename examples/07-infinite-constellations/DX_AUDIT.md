# Infinite Constellations DX audit

The example uses a generated `Slice`, the runtime from `@yantrix/core`, and concrete `Storage` adapters from `@yantrix/storage`.

## What worked well

- The generated `createInfiniteConstellationsSlice()` removes all manual `FSM`/`Event Adapter`/`Effect Matrix` registration.
- `placement.when()` preserves the model reference for invalid moves, which automatically suppresses commits, persistence and rendering.
- `placement.compose()` runs placement, line resolution, and turn rotation in order.
- `CoreLoop.whenIdle()` makes the complete command path deterministic in tests.
- `Storage` is independent from the game model. The same composition root uses LocalStorage in the browser, InMemory in tests and a deliberately failing adapter for failure tests.
- A versioned decorator plus `hydrateModel()` makes migration happen before any observer sees the model.

## Glue and casts

- The application supplies three domain `Model Transformers` to the generated `Slice`. This is intentional because the diagram declares bindings, not application business expressions.
- One `Source` adapter class and one `Destination` adapter factory are required. Their lifecycle is owned by `CoreLoop`.
- The generated coordinate fields in `Event Meta` have type `unknown`. The `Model Transformers` in `modelTransformers.ts` check that the coordinates are numbers before calling the game rules.
- No application cast is needed for the generated `Slice`, `Effect Matrix`, `ModelStore`, `EffectScheduler`, `Storage` binding or `Destination` model.
- The generated `Effect Matrix` is keyed by the three `Events` declared with `effect/`. The `Slice` and `CoreLoop` use the diagram's full `Event` type.

## Framework follow-ups

### `Effects` declared in `+ByPass` states are not observable

Generated reducers collapse a bypass state to its final state before `CoreLoop` asks the `Event Adapter` for emitted `Events`. An `Effect` emitter attached to the transient state therefore cannot be selected through the current generated `Slice` path.

A framework improvement should either collect emitted `Events` for every intermediate transition or reject `effect/` declarations on bypass states during codegen with a precise diagnostic.

### Browser `Sources` require an explicit pump

DOM commands are enqueued in a proper `IDataSource`, but a driver still has to call `CoreLoop.tick()` and then await `whenIdle()`. The example wraps this in `flushCommands()`. A future reactive `Source` driver could reduce this repeated browser glue without changing the deterministic manual API.

### `Destination` construction is verbose

A synchronous model renderer currently needs `createDataDestinationAdapter()(NamedDataDestination)`, an async resolver and `createTrigger()`. A small `createModelDestination()` convenience factory would preserve the contract while removing generic boilerplate.

### Generated files and repository linting

ESLint ignores `examples/*/src/generated/**`.

Generated class IDs currently include the generation timestamp, so an unchanged diagram still produces a different file on every run. The example therefore follows the repository-wide `**/generated` ignore contract and creates both artifacts in `predev`, `pretest` and `prebuild`. A framework follow-up should derive stable generated IDs from the diagram/class identity, leaving per-instance uniqueness to runtime instances.

## Manual gameplay/reload checklist

- [ ] Place stars at positive and negative coordinates.
- [ ] Pan away and return to the last move.
- [ ] Complete horizontal, vertical and both diagonal lines.
- [ ] Complete two crossing lines with one placement and receive two points/Nova charges.
- [ ] Cast Nova on an adjacent rival star; verify invalid targets are no-ops.
- [ ] Reload and verify the board, scores, charges, turn and current player.
- [ ] Reset with two-step confirmation and reload the empty universe.
- [ ] Disable LocalStorage and verify the visible memory-fallback status.
- [ ] Simulate a `Storage` quota error and verify gameplay continues with a visible warning.
- [ ] Check desktop and narrow viewport layouts.
