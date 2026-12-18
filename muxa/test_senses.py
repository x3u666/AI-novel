"""Offline sensory experiment checks without loading the graph."""
import unittest

from behaviour_inputs import INPUT_SIZE
from check_olfactory import candidate_ids
from compare_senses import LABELS, select_inputs
from report_senses import index_trials, jaccard


class SensesTest(unittest.TestCase):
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
