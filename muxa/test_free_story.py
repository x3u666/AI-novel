"""Offline contract checks for free-story saves, without a Groq key or graph."""
import unittest
from uuid import uuid4

from story_server import APIError, JOURNAL_VERSION, load_saved_session, parse_turn


class FreeStoryTest(unittest.TestCase):
    def setUp(self):
        self.payload = dict(turnId=str(uuid4()), afterTurn=None, event='Свистит ветер.',
                            reward=0, warning=1, exitOpen=0,
                            plan=dict(approach='Вера проверяет ставни.', wait='Вера слушает ветер.',
                                      withdraw='Вера укрывается.', memory='Код буя 4827.'))

    def test_restore_keeps_memory_and_prose(self):
        turn = dict(self.payload, action='withdraw', escaped=False,
                    startMs=0, endMs=100, elapsedMs=1, rewardCount=0, warningCount=28,
                    sourceEvents=250, indirectSpikes=110, sourceSha256='a'*64, networkSha256='b'*64,
                    prose='Вера укрывается за стойкой.')
        session = load_saved_session(dict(formatVersion=JOURNAL_VERSION, sessionId=str(uuid4()),
                                          seed=101, turns=[turn]))
        self.assertEqual(session.requests[turn['turnId']], self.payload)
        self.assertEqual(session.snapshot()['turns'], [turn])

    def test_invalid_plans(self):
        for changes in [dict(exitOpen=1), dict(revealRelic=0), dict(plan={}),
                        dict(plan=dict(self.payload['plan'], memory=' '))]:
            with self.assertRaises(APIError):
                parse_turn(dict(self.payload, **changes))


if __name__ == '__main__':
    unittest.main()
