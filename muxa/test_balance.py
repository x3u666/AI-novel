"""Offline checks for decision comparisons. No simulation or journal required."""
import unittest

from report_balance import calibrated_action, decisions, evaluate


class BalanceTest(unittest.TestCase):
    def test_minimum_and_ties(self):
        self.assertEqual(decisions(0, 3)['game'], 'withdraw')
        self.assertEqual(decisions(0, 7)['min7'], 'withdraw')
        self.assertEqual(decisions(0, 9)['min10'], 'wait')
        self.assertEqual(decisions(0, 10)['min10'], 'withdraw')
        self.assertEqual(decisions(28, 28)['min10'], 'wait')
        self.assertEqual(set(decisions(0, 0).values()), {'wait'})

    def test_calibration_compares_channels_at_different_scales(self):
        self.assertEqual(calibrated_action(30, 28), 'wait')
        self.assertEqual(calibrated_action(30, 14), 'approach')
        self.assertEqual(calibrated_action(26, 28), 'withdraw')
        self.assertEqual(calibrated_action(0, 9), 'wait')
        self.assertEqual(calibrated_action(0, 10), 'withdraw')
        self.assertEqual(calibrated_action(32, 32), 'wait')

    def test_margin_only_suppresses_small_differences(self):
        self.assertEqual(decisions(30, 27)['scaled'], 'approach')
        self.assertEqual(decisions(30, 27)['scaled+10'], 'wait')
        self.assertEqual(decisions(30, 23)['scaled+10'], 'approach')

    def test_incomplete_or_duplicate_trials_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'Incomplete'):
            evaluate([])
        trial = dict(seed=127, series='isolated', index=1,
                     turn=dict(reward=0, warning=0, rewardCount=0, warningCount=0, action='wait'))
        with self.assertRaisesRegex(ValueError, 'Unexpected'):
            evaluate([trial, trial])


if __name__ == '__main__':
    unittest.main()
