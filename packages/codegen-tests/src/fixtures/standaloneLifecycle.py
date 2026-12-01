"""Drive the generated Python machine with the same commands as the JavaScript targets."""
import json
import runpy
import sys
from unittest.mock import Mock, patch


def run(module, commands):
    # Only the initial state's emitter calls inc. Catch even emissions before bus subscription.
    boot = Mock(side_effect=AssertionError('constructing the machine evaluated an emitter'))
    with patch.dict(module['function_dictionary'], inc=boot):
        bus, machines, cleanup = module['create_event_bus']('lifecycle', {'session': module['create_session']})
    machine = machines['session']
    adapter = machine['event_adapter']
    states = {value: name for name, value in module['states_dictionary'].items()}
    deliveries = []
    rows = []

    def observe(event):
        deliveries.append({'meta': event['meta'], 'visible': machine['get_context']()['context']['marker']})

    bus.subscribe(module['event_dictionary']['marked'], observe)
    try:
        with patch.object(adapter, 'handle_transition', wraps=adapter.handle_transition) as emit:
            for operation, *args in commands:
                row = {}
                if operation == 'direct':
                    name, value = args
                    result = machine['dispatch']({'action': module['actions_dictionary'][name], 'payload': {'value': value}})
                    row['result'] = {**result, 'state': states[result['state']], 'context': dict(result['context'])}
                elif operation == 'event':
                    name, value = args
                    bus.dispatch({'event': module['event_dictionary'][name], 'meta': {'value': value}})
                elif operation == 'discard':
                    machine['disable'](True)
                elif operation == 'cleanup':
                    cleanup()
                elif operation != 'initial':
                    machine[operation]()

                snapshot = machine['get_context']()
                row.update(state=states[snapshot['state']], context=snapshot['context'], cycle=machine['current_cycle'](),
                           emits=[call.args[0]['context']['marker'] for call in emit.call_args_list], deliveries=list(deliveries))
                rows.append(row)
                deliveries.clear()
                emit.reset_mock()
    finally:
        cleanup()
    return rows


if __name__ == '__main__':
    print(json.dumps(run(runpy.run_path(sys.argv[1]), json.load(sys.stdin))))
