"""Execute the TypeScript scheduler's parity scenarios against a generated Python module."""
import json
from pathlib import Path
import runpy
import sys


def run(module, batches, **options):
    ids = module['event_dictionary']
    store = module['ModelStore']({'count': 0, 'label': 'initial'}, **options)
    observers = []
    store.subscribe(lambda next_model, previous: observers.append([previous, next_model]))
    scheduler = module['EffectScheduler'](store)

    debit = module['when_model'](
        lambda event, model: model['count'] >= event['meta']['amount'],
        lambda event, model: {**model, 'count': model['count'] - event['meta']['amount']},
    )

    def reject(event, model):
        raise RuntimeError('broken effect')

    scheduler.add_matrix({
        ids['adjust']: [
            lambda event, model: {**model, 'count': model['count'] + event['meta']['amount']},
            lambda event, model: {**model, 'label': f"count:{model['count']}"},
        ],
    })
    scheduler.add_matrix({
        ids['adjust']: [lambda event, model: {**model, 'count': model['count'] * 2}],
        ids['debit']: [debit],
        ids['reject']: [reject],
    })

    rows = []
    for batch in batches:
        previous = store.get()
        for name, amount in batch:
            scheduler.enqueue({'event': ids[name], 'meta': {'amount': amount}})
        assert store.get() is previous
        assert scheduler.pending_count == len(batch)
        try:
            result = scheduler.flush()
            assert result['previous_model'] is previous
            assert result['model'] is store.get()
            outcome = {'processed': result['processed_events'], 'applied': result['applied_effects'],
                       'changed': result['changed']}
        except RuntimeError as error:
            outcome = {'error': str(error)}
        assert scheduler.pending_count == 0
        rows.append({'model': store.get(), 'same': store.get() is previous,
                     'observers': len(observers), 'outcome': outcome})
    return {'rows': rows, 'observers': observers}


if __name__ == '__main__':
    sys.path.insert(0, str(Path(sys.argv[1]).resolve().parent))
    module = runpy.run_path(sys.argv[1])
    batches = json.load(sys.stdin)
    print(json.dumps({
        'default': run(module, batches),
        'frozen': run(module, batches, freeze=True, validate_serializable=True),
    }))
