"""Offline contract checks for free-story saves, without a Groq key or graph."""
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import numpy as np

from behaviour_rules import stimulus_levels
from story_server import APIError, JOURNAL_VERSION, StoryService, StorySimulation, load_saved_session, parse_turn


class FreeStoryTest(unittest.TestCase):
    def setUp(self):
        self.payload = dict(turnId=str(uuid4()), afterTurn=None, event='Свистит ветер.',
                            reward=0, warning=1, exitOpen=0,
                            plan=dict(approach='Вера проверяет ставни.', wait='Вера слушает ветер.',
                                      withdraw='Вера укрывается.', memory='Код буя 4827.'))

    def test_restore_keeps_memory_and_prose(self):
        self.payload['plan']['heroName'] = 'Вера'
        turn = dict(self.payload, action='withdraw', escaped=False,
                    startMs=0, endMs=100, elapsedMs=1, rewardCount=0, warningCount=28,
                    sourceEvents=250, indirectSpikes=110, sourceSha256='a'*64, networkSha256='b'*64,
                    prose='Вера укрывается за стойкой.', thought='Мне бы переждать этот ветер.')
        session = load_saved_session(dict(formatVersion=JOURNAL_VERSION, sessionId=str(uuid4()),
                                          seed=101, turns=[turn]))
        self.assertEqual(session.requests[turn['turnId']], self.payload)
        self.assertEqual(session.snapshot()['turns'], [turn])

        # A retry after reconnecting must return the original measurements.
        journal = Mock()
        journal.read.return_value = None
        service = StoryService(Mock(), journal, {}, 101)
        self.addCleanup(service.close)
        service.session = session
        status, snapshot = service.turn(session.session_id, self.payload)
        self.assertEqual(status, 200)
        self.assertEqual(snapshot['turns'], [turn])
        journal.write.assert_not_called()
        session.status = 'ready'
        session.turns[turn['turnId']] = {k: v for k, v in turn.items() if k not in ('thought', 'prose')}
        service.narrate(session.session_id, turn['turnId'], turn['prose'], turn['thought'])
        service.narrate(session.session_id, turn['turnId'], 'Повтор.', 'Другая мысль.')
        journal.write.assert_called_once()
        self.assertEqual(load_saved_session(journal.write.call_args.args[0]).snapshot()['turns'], [turn])

    def test_invalid_plans(self):
        for changes in [dict(exitOpen=1), dict(revealRelic=0), dict(plan={}),
                        dict(plan=dict(self.payload['plan'], heroName='а' * 65)),
                        dict(plan=dict(self.payload['plan'], memory=' '))]:
            with self.assertRaises(APIError):
                parse_turn(dict(self.payload, **changes))

    def test_percentages_require_consistent_flags(self):
        levels = dict(reward=0, warning=35)
        payload = dict(self.payload, intensity=levels)
        self.assertEqual(parse_turn(payload), payload)
        for invalid in [None, {}, dict(levels, extra=1), dict(levels, reward=1),
                        *[dict(levels, warning=v) for v in (0, True, 0.5, '35', 101, -5)]]:
            with self.assertRaises(APIError):
                parse_turn(dict(payload, intensity=invalid))
        with self.assertRaises(APIError):
            parse_turn(dict(payload, warningBoost=0.1))

    def test_feedback_only_amplifies_existing_conflicts(self):
        for reward, warning in [(0, 0), (0, 65), (35, 0)]:
            levels, boost = stimulus_levels(dict(reward=reward, warning=warning), 1)
            self.assertEqual((levels, boost), ((reward / 100, warning / 100), 0))
        self.assertEqual(stimulus_levels(dict(reward=75, warning=100), 1), ((0.75, 1.1), 0.1))

    def test_activity_counts_unique_ids_including_inputs_but_not_source_events(self):
        groups = {'reward': [1], 'warning': [2]}
        readouts = {'reward': [3], 'warning': [4]}
        with patch('story_server.prepare_inputs', return_value=(groups, {}, readouts)), \
                patch('story_server.FlyWireSimulation') as graph:
            graph.return_value.excluded_input_ids = []
            engine = StorySimulation('numpy', 101)
            events = graph.return_value.run_turn.return_value
            events.source = np.array([[0, 1]])
            events.network = np.array([[0, 1], [1, 4], [2, 4], [2, 5], [4, 4]])
            turn = engine.step(self.payload, 1)
            self.assertEqual(turn['activity'], dict(activeNeurons=3, networkSpikes=5))
            self.assertEqual((turn['sourceEvents'], turn['indirectSpikes'], turn['warningCount']), (1, 4, 1))
            events.network = np.empty((0, 2), dtype=int)
            self.assertEqual(engine.step(self.payload, 2)['activity'], dict(activeNeurons=0, networkSpikes=0))

    def test_legacy_and_graded_turns_replay_with_the_same_feedback(self):
        groups = {'reward': list(range(20)), 'warning': list(range(20, 40))}
        readouts = {'reward': list(range(40, 72)), 'warning': list(range(72, 104))}
        def simulate(ticks, times, slots):
            # A nine-cell warning triggers the legacy rule but falls below 10.
            return Mock(source=np.column_stack((times, slots)),
                        network=np.column_stack((np.arange(9), np.arange(72, 81))))

        with patch('story_server.prepare_inputs', return_value=(groups, {}, readouts)), \
                patch('story_server.FlyWireSimulation') as graph:
            graph.return_value.excluded_input_ids = []
            graph.return_value.run_turn.side_effect = simulate
            engine = StorySimulation('numpy', 101)
            second = dict(self.payload, turnId=str(uuid4()), afterTurn=self.payload['turnId'],
                          reward=1, intensity=dict(reward=60, warning=80))
            turns = [dict(engine.step(payload, i), escaped=False)
                     for i, payload in enumerate([self.payload, second], 1)]
            self.assertEqual([t['action'] for t in turns], ['withdraw', 'wait'])
            self.assertNotIn('scores', turns[0]['activity'])
            self.assertAlmostEqual(turns[1]['activity']['scores']['warning'], 35 + (9 - 6.2) * 25 / (14.6 - 6.2))
            self.assertEqual(turns[1]['activity']['scores']['reward'], 0)
            self.assertEqual(turns[1]['warningBoost'], 0.1 * 9 / 64)
            journal = Mock()
            old_turn = dict(turns[0])
            del old_turn['activity']
            journal.read.return_value = dict(formatVersion=JOURNAL_VERSION, sessionId=str(uuid4()),
                                             seed=101, turns=[old_turn, turns[1]], simulation={})
            for count in [-1, 10, False, 8]:
                corrupt = dict(old_turn, activity=dict(activeNeurons=count, networkSpikes=9))
                with self.assertRaises(ValueError):
                    load_saved_session(dict(journal.read.return_value, turns=[corrupt]))
            service = StoryService(lambda seed: StorySimulation('numpy', seed), journal, {}, 101)
            self.addCleanup(service.close)
            service.worker.submit(lambda: None).result(timeout=5)
            self.assertEqual(service.session.status, 'ready')
            self.assertEqual(service.simulation.tension, engine.tension)
            status, result = service.turn(service.session.session_id, second)
            self.assertEqual(status, 200)
            self.assertEqual(result['turns'], turns)
            journal.write.assert_not_called()
            self.assertEqual(graph.return_value.run_turn.call_count, 4)


if __name__ == '__main__':
    unittest.main()
