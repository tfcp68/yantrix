"""Contracts for the store and scheduler exported by a generated Python module."""
import copy
from datetime import datetime
from decimal import Decimal
from enum import Enum, IntEnum
import json
from pathlib import Path
import pickle
import runpy
import sys
import unittest
from unittest.mock import Mock


class Status(str, Enum):
    READY = 'ready'


class Priority(IntEnum):
    HIGH = 2


class StoreContracts(unittest.TestCase):
    def test_notifies_all_subscribers_and_aggregates_original_errors_after_commit(self):
        previous, current = {'count': 0}, {'count': 1}
        store = ModelStore(previous)
        scheduler = EffectScheduler(store, [{1: [lambda _event, _model: current]}])
        first, second = ValueError('first failure'), RuntimeError('second failure')
        calls = []

        def observe(name, failure=None):
            def listener(next_model, previous_model):
                calls.append(name)
                self.assertIs(store.get(), next_model)
                self.assertIs(next_model, current)
                self.assertIs(previous_model, previous)
                if failure is not None:
                    raise failure
            return listener

        store.subscribe(observe('first', first))
        store.subscribe(observe('second', second))
        store.subscribe(observe('last'))
        with self.assertRaises(ModelSubscriberError) as raised:
            scheduler.enqueue({'event': 1}).flush()
        self.assertEqual(calls, ['first', 'second', 'last'])
        self.assertEqual(len(raised.exception.errors), 2)
        self.assertIs(raised.exception.errors[0], first)
        self.assertIs(raised.exception.errors[1], second)
        self.assertIs(store.get(), current)
        self.assertEqual(scheduler.pending_count, 0)
        empty = scheduler.flush()
        self.assertEqual(empty['processed_events'], 0)
        self.assertIs(empty['model'], current)
        self.assertEqual(calls, ['first', 'second', 'last'])

    def test_opt_in_freeze_protects_initial_and_subsequent_nested_snapshots(self):
        children = [{'count': 1}]
        initial = {'children': children, 'alias': children}
        self.assertIs(ModelStore(initial).get(), initial)
        store = ModelStore(initial, freeze=True)
        frozen = store.get()
        self.assertIs(frozen['children'], frozen['alias'])
        with self.assertRaises(TypeError):
            frozen['children'][0]['count'] = 2
        with self.assertRaises(TypeError):
            del frozen['children'][0]
        children[0]['count'] = 10
        self.assertEqual(frozen['children'][0]['count'], 1)

        observations = []
        store.subscribe(lambda next_model, previous: observations.append((next_model, previous)))
        store.commit(frozen)
        self.assertEqual(observations, [])
        store.commit({'children': [2]})
        self.assertIs(observations[0][0], store.get())
        self.assertIs(observations[0][1], frozen)
        with self.assertRaises(TypeError):
            store.get()['children'][0] = 3

    def test_opt_in_validation_rejects_bad_values_without_replacing_the_model(self):
        opaque = {'value': object()}
        self.assertIs(ModelStore(opaque).get(), opaque)
        with self.assertRaises(TypeError):
            ModelStore(opaque, validate_serializable=True)
        shared = ['valid', True, None, 1, 0.5]
        initial = {'left': shared, 'right': shared}
        store = ModelStore(initial, validate_serializable=True)
        calls = []
        store.subscribe(lambda next_model, previous: calls.append(next_model))
        cyclic = []
        cyclic.append(cyclic)
        for label, bad in [('cycle', cyclic), ('nan', float('nan')), ('infinite', float('inf')),
                           ('key', {1: 'one'}), ('object', object())]:
            with self.subTest(label=label):
                with self.assertRaises(TypeError):
                    store.commit({'nested': [bad]})
                self.assertIs(store.get(), initial)
                self.assertEqual(calls, [])
        replacement = {'nested': [1]}
        store.commit(replacement)
        self.assertEqual(calls, [replacement])

    def test_freezing_domain_values_and_validating_json_are_independent(self):
        stamp = datetime(2026, 12, 1, 10, 30)
        amount = Decimal('13.50')
        shared = {'count': 1}
        source = {7: stamp, 'amount': amount, 'status': Status.READY, 'priority': Priority.HIGH,
                  'values': (shared,), 'alias': shared}
        frozen = ModelStore(source, freeze=True).get()
        self.assertIs(type(frozen[7]), datetime)
        self.assertEqual(frozen[7], stamp)
        self.assertIs(type(frozen['amount']), Decimal)
        self.assertEqual(frozen['amount'], amount)
        self.assertIs(frozen['status'], Status.READY)
        self.assertIs(frozen['priority'], Priority.HIGH)
        self.assertIs(type(frozen['values']), tuple)
        self.assertIs(frozen['values'][0], frozen['alias'])
        with self.assertRaises(TypeError):
            frozen['values'][0]['count'] = 2
        shared['count'] = 3
        self.assertEqual(frozen['alias']['count'], 1)

        # Each candidate has only one non-JSON feature, so a bad key cannot mask an invalid value.
        for freeze in (False, True):
            strict = ModelStore({'valid': True}, freeze=freeze, validate_serializable=True)
            previous = strict.get()
            for value in (stamp, amount, Status.READY, Priority.HIGH, (1,), {Status.READY: True}, {7: True}):
                with self.subTest(freeze=freeze, value=value):
                    candidate = ModelStore({'nested': [value]}, freeze=True).get()
                    with self.assertRaises(TypeError):
                        strict.commit(candidate)
                    self.assertIs(strict.get(), previous)

    def test_shallow_copy_deepcopy_and_pickle_of_frozen_dicts_and_lists(self):
        children = []
        root = {'children': children, 'alias': children}
        root['self'] = root
        children.extend([root, children])
        frozen = ModelStore(root, freeze=True).get()
        frozen_children = frozen['children']
        self.assertIs(frozen['self'], frozen)
        self.assertIs(frozen['alias'], frozen_children)
        self.assertIs(frozen_children[0], frozen)
        self.assertIs(frozen_children[1], frozen_children)
        with self.assertRaises(TypeError):
            ModelStore(frozen, validate_serializable=True)

        shallow_dict = copy.copy(frozen)
        shallow_list = copy.copy(frozen_children)
        self.assertIs(type(shallow_dict), dict)
        self.assertIs(type(shallow_list), list)
        self.assertIs(shallow_dict['children'], frozen_children)
        self.assertIs(shallow_list[0], frozen)
        self.assertIs(shallow_list[1], frozen_children)
        shallow_dict['new'] = True
        shallow_list.append(1)
        with self.assertRaises(TypeError):
            shallow_dict['children'].append(1)
        self.assertNotIn('new', frozen)
        self.assertEqual(len(frozen_children), 2)

        def pickle_round_trip(value):
            return pickle.loads(pickle.dumps(value))

        for clone in (copy.deepcopy, pickle_round_trip):
            with self.subTest(operation=clone.__name__):
                restored = clone(frozen)
                items = restored['children']
                self.assertIs(type(restored), dict)
                self.assertIs(type(items), list)
                self.assertIs(restored['alias'], items)
                self.assertIs(restored['self'], restored)
                self.assertIs(items[0], restored)
                self.assertIs(items[1], items)
                restored['new'] = True
                items.append(1)

                restored_list = clone(frozen_children)
                self.assertIs(type(restored_list), list)
                self.assertIs(restored_list[1], restored_list)
                self.assertIs(restored_list[0]['children'], restored_list)
                restored_list.append(1)
                self.assertNotIn('new', frozen)
                self.assertEqual(len(frozen_children), 2)


class SchedulerContracts(unittest.TestCase):
    def test_guarded_transform_receives_the_event_and_current_model_only_on_a_match(self):
        previous, current = {'count': 0}, {'count': 1}
        event = {'event': 1}
        predicate = Mock(side_effect=[False, True])
        transform = Mock(return_value=current)
        guarded = module['when_model'](predicate, transform)
        self.assertIs(guarded(event, previous), previous)
        transform.assert_not_called()
        self.assertIs(guarded(event, previous), current)
        transform.assert_called_once_with(event, previous)

    def test_none_effect_discards_tentative_work_and_consumes_the_batch(self):
        initial = {'count': 0}
        store = ModelStore(initial)
        commits = []
        store.subscribe(lambda next_model, previous: commits.append(next_model))
        scheduler = EffectScheduler(store)
        scheduler.add_matrix({1: [lambda event, model: {'count': model['count'] + 1}], 2: [lambda event, model: None]})
        scheduler.enqueue({'event': 1}).enqueue({'event': 2}).enqueue({'event': 1})
        with self.assertRaises(TypeError):
            scheduler.flush()
        self.assertIs(store.get(), initial)
        self.assertEqual(commits, [])
        self.assertEqual(scheduler.pending_count, 0)
        self.assertEqual(scheduler.flush()['processed_events'], 0)
        scheduler.enqueue({'event': 1}).flush()
        self.assertEqual(commits, [{'count': 1}])

    def test_numeric_json_keys_and_idempotent_matrix_removal(self):
        store = ModelStore([])
        scheduler = EffectScheduler(store)

        def append_first(_event, model):
            return [*model, 'first']

        def append_second(_event, model):
            return [*model, 'second']

        event_id = 37
        json_key = next(iter(json.loads(json.dumps({event_id: []}))))
        remove = scheduler.add_matrix({json_key: [append_first]})
        scheduler.add_matrix({event_id: [append_second]})
        scheduler.enqueue({'event': event_id}).flush()
        self.assertEqual(store.get(), ['first', 'second'])
        remove()
        remove()
        scheduler.enqueue({'event': event_id}).flush()
        self.assertEqual(store.get(), ['first', 'second', 'second'])

        for key in ('not-an-id', ''):
            with self.subTest(key=key):
                with self.assertRaises(TypeError):
                    scheduler.add_matrix({event_id: [append_first], key: [append_first]})
        result = scheduler.enqueue({'event': event_id}).flush()
        self.assertEqual(result['applied_effects'], 1)
        self.assertEqual(store.get(), ['first', 'second', 'second', 'second'])


if __name__ == '__main__':
    entry = Path(sys.argv.pop(1)).resolve()
    sys.path.insert(0, str(entry.parent))
    module = runpy.run_path(str(entry))
    ModelStore = module['ModelStore']
    EffectScheduler = module['EffectScheduler']
    ModelSubscriberError = module['ModelSubscriberError']
    unittest.main()
