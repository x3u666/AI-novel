"""Replay candidate rules on identical FlyWire readouts, without rerunning the graph."""
from collections import Counter
import json
from pathlib import Path
import sys

import numpy as np

from behaviour_rules import choose_action
from compare_balance import CHECK_SEEDS, SCENES, STORY


# Frozen before validation: mean active counts on the single-channel trials
# of compare_intensity.py, 32 neurons per readout, seeds 101/103/107/109/113.
LEVELS = (0, 15, 35, 60, 90, 100)
REWARD_COUNTS = (0, 8.4, 20.4, 26.4, 29.6, 30)
WARNING_COUNTS = (0, 2.8, 6.2, 14.6, 24.8, 28)


def calibrated_action(reward, warning, margin=10):
    """Compare equivalent stimulus levels using only measured counts."""
    interest = np.interp(reward, REWARD_COUNTS, LEVELS)
    anxiety = np.interp(warning, WARNING_COUNTS, LEVELS)
    if reward >= 10 and interest - anxiety > margin:
        return 'approach'
    if warning >= 10 and anxiety - interest > margin:
        return 'withdraw'
    return 'wait'


def decisions(reward, warning):
    original = choose_action(reward, warning)
    peak = max(reward, warning)
    return {
        'game': original,
        'min7': original if peak >= 7 else 'wait',
        'min10': original if peak >= 10 else 'wait',
        'scaled': calibrated_action(reward, warning, margin=0),
        'scaled+10': calibrated_action(reward, warning),
    }


def evaluate(trials):
    tables = {}
    seen = set()
    for row in trials:
        series, index, seed = row['series'], row['index'], row['seed']
        scenes = {'isolated': SCENES, 'story': STORY}[series]
        key = series, index, seed
        if key in seen or seed not in CHECK_SEEDS or not 1 <= index <= len(scenes):
            raise ValueError(f'Unexpected trial {key}')
        seen.add(key)
        turn = row['turn']
        reward, warning = scenes[index - 1]
        if (turn['reward'], turn['warning']) != (reward / 100, warning / 100):
            raise ValueError(f'Wrong signals for {key}')
        actions = decisions(turn['rewardCount'], turn['warningCount'])
        if actions['game'] != turn['action']:
            raise ValueError(f'Game decision mismatch for {key}')
        table = tables.setdefault((series, index), {name: Counter() for name in actions})
        for name, action in actions.items():
            table[name][action] += 1
    if len(seen) != len(CHECK_SEEDS) * (len(SCENES) + len(STORY)):
        raise ValueError('Incomplete set of validation trials')
    return tables


def main(path):
    tables = evaluate(json.loads(path.read_text(encoding='utf8')))
    for series, scenes in [('isolated', SCENES), ('story', STORY)]:
        print(series, 'approach/withdraw/wait')
        print('turn   input', *(f'{name:>10}' for name in tables[series, 1]))
        for index, (reward, warning) in enumerate(scenes, 1):
            cells = []
            for counts in tables[series, index].values():
                cell = '/'.join(str(counts[a]) for a in ('approach', 'withdraw', 'wait'))
                cells.append(f'{cell:>10}')
            print(f'{index:4} {reward:3}/{warning:3}', *cells)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
