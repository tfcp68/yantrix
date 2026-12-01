"""Report bypass emission batches and bus deliveries for the generated Python consumer."""
import json
import runpy
import sys
from unittest.mock import Mock, patch


def run(module):
    boot = Mock(side_effect=AssertionError('evaluated initial emitter during construction'))
    with patch.dict(module['function_dictionary'], inc=boot):
        bus, machines, cleanup = module['create_event_bus']('chain', {'machine': module['create_chain']})
    machine = machines['machine']
    event_names = {value: name for name, value in module['event_dictionary'].items()}
    state_names = {value: name for name, value in module['states_dictionary'].items()}
    batches = []
    deliveries = []

    def snapshot():
        current = machine['get_context']()
        return {'state': state_names[current['state']], 'marker': current['context']['marker']}

    def entry(event):
        meta = event['meta']
        return [event_names[event['event']], meta['marker'], meta['stateName'], state_names.get(meta['stateId'])]

    def go(marker):
        machine['dispatch']({'action': module['actions_dictionary']['Go'], 'payload': {'marker': marker}})

    unsubscribe = machine['on_emitted_events'](
        lambda events: batches.append({'entries': list(map(entry, events)), 'visible': snapshot()}))
    try:
        for event_id in event_names:
            bus.subscribe(event_id, lambda event: deliveries.append(entry(event)))
        go(4)
        machine['pause']()
        go(6)
        go(8)
        paused = {**snapshot(), 'batches': len(batches), 'deliveries': len(deliveries)}
        machine['resume']()
        go(10)
        return {'ranBootEmitter': boot.called, 'paused': paused, 'batches': batches, 'deliveries': deliveries}
    finally:
        unsubscribe()
        cleanup()


if __name__ == '__main__':
    print(json.dumps(run(runpy.run_path(sys.argv[1]))))
