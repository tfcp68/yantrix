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
        return [event_names[event['event']], meta['marker'], meta['stateName'], state_names.get(meta['stateId']),
                meta['actionName'], meta['actionId'], meta['cycle']]

    def go(marker, action='Go'):
        machine['dispatch']({'action': module['actions_dictionary'][action], 'payload': {'marker': marker}})

    unsubscribe = machine['on_emitted_events'](
        lambda events: batches.append({'entries': list(map(entry, events)), 'visible': snapshot()}))
    try:
        for event_id in event_names:
            bus.subscribe(event_id, lambda event: deliveries.append(entry(event)))
        go(4)
        inspection, = machine['event_adapter'].handle_event({'event': module['event_dictionary']['inspect'], 'meta': {}})
        machine['pause']()
        go(6)
        go(8, 'Again')
        paused = {**snapshot(), 'batches': len(batches), 'deliveries': len(deliveries)}
        machine['resume']()
        go(10)
        return {'ranBootEmitter': boot.called, 'inspected': inspection['payload'], 'paused': paused,
                'batches': batches, 'deliveries': deliveries}
    finally:
        unsubscribe()
        cleanup()


def run_loop(module, commands):
    machine = module['create_loop']()
    states = {value: name for name, value in module['states_dictionary'].items()}
    batches = []
    results = []
    unsubscribe = machine['on_emitted_events'](lambda events: batches.append([event['meta']['count'] for event in events]))
    try:
        for command in commands:
            if isinstance(command, str):
                machine[command]()
                continue
            name = command['name']
            payload = {key: value for key, value in command.items() if key != 'name'}
            action = {'action': module['actions_dictionary'][name], 'payload': payload}
            if name == 'Prepare':
                machine['dispatch'](action)
                continue
            error = None
            try:
                machine['dispatch'](action)
            except Exception as cause:
                error = str(cause)
            snapshot = machine['get_context']()
            results.append({
                'error': error, 'state': states[snapshot['state']], 'count': snapshot['context']['count'],
                'entryEpoch': snapshot['context']['entryEpoch'], 'action': machine['last_action'](), 'cycle': machine['current_cycle'](),
                'epoch': module['get_epoch'](), 'batches': list(batches),
            })
            batches.clear()
        return results
    finally:
        unsubscribe()


if __name__ == '__main__':
    module = runpy.run_path(sys.argv[1])
    print(json.dumps(run_loop(module, json.load(sys.stdin)) if sys.argv[2:] == ['loop'] else run(module)))
