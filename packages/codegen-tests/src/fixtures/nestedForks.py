import json
import runpy
import sys


def run(module, cases):
    guards = []

    def probe(name, value):
        guards.append(name)
        return value is True

    for name in ('outer', 'inner', 'second', 'deep', 'later'):
        module['function_dictionary'][f'{name}Guard'] = lambda value, name=name: probe(name, value)
    states = {value: name for name, value in module['states_dictionary'].items()}
    results = []
    for case in cases:
        machine = module['create_nested_fork']()
        events = []
        machine['on_emitted_events'](events.extend)
        guards.clear()
        action = module['actions_dictionary'][case['action']]
        payload = dict.fromkeys(case['matching'], True)
        snapshot = machine['dispatch']({'action': action, 'payload': payload})
        results.append({
            'state': states[snapshot['state']], 'context': snapshot['context'],
            'emissions': len(events), 'guards': list(guards),
        })
    return results


if __name__ == '__main__':
    print(json.dumps(run(runpy.run_path(sys.argv[1]), json.load(sys.stdin))))
