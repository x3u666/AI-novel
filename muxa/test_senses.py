"""Offline sensory experiment checks without loading the graph."""
import unittest
from types import SimpleNamespace

import numpy as np

from behaviour_inputs import INPUT_SIZE
from check_olfactory import candidate_ids
from compare_odor_history import measure
from compare_senses import LABELS, select_inputs
from report_odor_history import checked_rows, verify_turn
from report_senses import index_trials, jaccard


class SensesTest(unittest.TestCase):
    def test_silent_window_distinguishes_spikes_and_unique_cells(self):
        events = SimpleNamespace(network=np.array([[0, 7], [2, 8], [5, 7], [6, 9]]), source=[])
        result = measure(events, {'descending': {7, 8}, 'motor': {9}}, [7],
                         {'reward': [1], 'warning': [2]})
        self.assertEqual((result['active'], result['hits'], result['spikes']), (3, 1, 2))
        self.assertEqual(result['lastTick'], 5)
        self.assertEqual(result['motor'], ['9'])
        verify_turn(result, {'7'}, silent=True)
        with self.assertRaisesRegex(ValueError, 'External input'):
            verify_turn(dict(result, sourceEvents=1), {'7'}, silent=True)
        with self.assertRaisesRegex(ValueError, 'candidate count'):
            verify_turn(dict(result, hits=2), {'7'})

    def test_history_report_requires_all_seeds_and_separate_readout(self):
        data = dict(candidates=list(map(str, range(92))), inputs=['101'], trials=[])
        with self.assertRaisesRegex(ValueError, 'Incomplete'):
            checked_rows(data)
        with self.assertRaisesRegex(ValueError, 'Invalid readout'):
            checked_rows(dict(data, inputs=['1']))

    def test_samples_are_reproducible_disjoint_and_exclude_game_cells(self):
        groups = {label: list(map(str, range(300))) for label in LABELS.values()}
        controls = {'reward': list(range(20)), 'warning': list(range(20, 40))}
        readouts = {'reward': list(range(40, 72)), 'warning': list(range(72, 104))}
        samples = select_inputs(groups, controls, readouts)
        self.assertEqual(samples, select_inputs(groups, controls, readouts))
        ids = [key for pool in samples.values() for key in pool]
        self.assertEqual(len(set(ids)), len(samples) * INPUT_SIZE)
        self.assertFalse(set(ids).intersection(range(40, 104)))

    def test_candidates_require_every_positive_and_no_controls(self):
        rows = [dict(name='olfactory_A', active=['a', 'b', 'c', 'd']),
                dict(name='olfactory_B', active=['a', 'b', 'd']),
                dict(name='visual_A', active=['b'])]
        self.assertEqual(candidate_ids(rows, {'a', 'b', 'c'}), {'a'})
        with self.assertRaises(ValueError):
            candidate_ids(rows[:2], {'a'})

    def test_empty_activity_is_not_perfect_similarity(self):
        self.assertIsNone(jaccard([], []))
        self.assertEqual(jaccard(['a'], []), 0)
        self.assertEqual(jaccard(['a', 'b'], ['b', 'c']), 1 / 3)

    def test_duplicate_or_incomplete_trials_fail(self):
        row = dict(name='reward', action='approach', rewardCount=30, warningCount=0)
        for rows in ([], [row, row]):
            with self.assertRaises(ValueError):
                index_trials(rows, ('name',), {('reward',)})


if __name__ == '__main__':
    unittest.main()
