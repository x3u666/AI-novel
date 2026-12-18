"""Replay matched story turns after different histories, outside the user's session."""
from collections import Counter
from datetime import datetime
import json

from behaviour_rules import SEEDS
import story_server as story
from compare_stimuli import ROOT


CUES = {'-': (0, 0), 'R': (1, 0), 'W': (0, 1), 'M': (1, 1)}
CASES = {
    'M': ['---', 'WWW', 'RRR', '--W', '-W-', 'W--'],
    'W': ['---', 'WWW'],
    'R': ['---', '-RW'],
}


def main():
    runs = ROOT / 'runs'
    output = runs / datetime.now().strftime('history-%Y%m%d-%H%M%S-%f')
    output.mkdir()
    print(output, flush=True)
    story.CYTHON_CACHE = runs / 'sugar-cache'
    engine = story.StorySimulation('cython', SEEDS[0])
    network = engine.simulation.network
    network.store()
    trials = []
    for seed in SEEDS:
        engine.seed = seed
        for cue, histories in CASES.items():
            baseline = None
            for history in histories:
                network.restore()
                turns = []
                for number, symbol in enumerate(history + cue, 1):
                    reward, warning = CUES[symbol]
                    turns.append(engine.step(dict(reward=reward, warning=warning), number))
                last = turns[-1]
                if baseline is None:
                    baseline = last
                if last['sourceSha256'] != baseline['sourceSha256']:
                    raise RuntimeError('Unmatched test inputs')
                trials.append(dict(seed=seed, history=history, cue=cue, turns=turns,
                                   changed=last['action'] != baseline['action'],
                                   activity=last['networkSha256'] != baseline['networkSha256']))
        (output / 'trials.json').write_text(json.dumps(trials, indent=2), encoding='utf8')
        print(seed, [r['turns'][-1]['action'] for r in trials if r['seed'] == seed], flush=True)
    for cue, histories in CASES.items():
        for history in histories:
            batch = [r for r in trials if r['history'] == history and r['cue'] == cue]
            print(history, cue, Counter(r['turns'][-1]['action'] for r in batch),
                  'changed', sum(r['changed'] for r in batch),
                  'activity', sum(r['activity'] for r in batch))


if __name__ == '__main__':
    main()
