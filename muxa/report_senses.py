"""Verify and summarize both sensory experiments from local output files."""
from collections import Counter
import json
from pathlib import Path
from statistics import mean
import sys

from behaviour_inputs import INPUT_SIZE
from behaviour_rules import SEEDS, choose_action
from compare_senses import LABELS


def jaccard(first, second):
    a, b = set(first), set(second)
    return len(a & b) / len(a | b) if a or b else None


def index_trials(rows, fields, expected):
    by_key = {tuple(row[field] for field in fields): row for row in rows}
    if len(by_key) != len(rows) or by_key.keys() != expected:
        raise ValueError('Missing, duplicate or unexpected trial')
    for row in rows:
        if row['action'] != choose_action(row['rewardCount'], row['warningCount']):
            raise ValueError('Action does not match the game')
    return by_key


def report_senses(data):
    samples = data['samples']
    names = ['reward', 'warning'] + [s + tag for s in LABELS for tag in ('_A', '_B')]
    ids = set().union(*samples.values())
    if (set(samples) != set(names) or len(ids) != INPUT_SIZE * len(names)
            or any(len(pool) != INPUT_SIZE for pool in samples.values())):
        raise ValueError('Expected disjoint input groups of equal size')
    expected = {(seed, name, False) for seed in SEEDS for name in names}
    expected.update((SEEDS[0], name, True) for name in names)
    rows = index_trials(data['trials'], ('seed', 'name', 'disconnected'), expected)
    for seed in SEEDS:
        if len({r['template'] for r in rows.values() if r['seed'] == seed}) != 1:
            raise ValueError('Mismatched stimulus timing')
    for row in rows.values():
        if ids.intersection(row['active']) or len(set(row['active'])) != len(row['active']):
            raise ValueError('Invalid indirect activity')
        if row['disconnected'] and (row['spikes'] or row['active']):
            raise ValueError('Unexpected propagation')
    print('sample, mean active, mean descending, mean motor, actions')
    for name in names:
        batch = [rows[seed, name, False] for seed in SEEDS]
        print(name, mean(len(r['active']) for r in batch),
              mean(r['descending'] for r in batch), mean(r['motor'] for r in batch),
              dict(Counter(r['action'] for r in batch)))
    for sense in LABELS:
        scores = [jaccard(rows[seed, sense + '_A', False]['active'],
                          rows[seed, sense + '_B', False]['active']) for seed in SEEDS]
        valid = [score for score in scores if score is not None]
        print(sense, 'A/B Jaccard', mean(valid) if valid else None, 'pairs', len(valid))


def report_olfactory(records):
    scenes = ('reward', 'warning', 'mixed')
    expected = {(seed, scene, sample) for seed in SEEDS for scene in scenes
                for sample in ('none', 'A', 'B')}
    rows = index_trials(records, ('seed', 'scene', 'sample'), expected)
    for scene in scenes:
        changed = Counter()
        for seed in SEEDS:
            base = rows[seed, scene, 'none']
            for sample in ('A', 'B'):
                trial = rows[seed, scene, sample]
                if trial['base'] != base['base']:
                    raise ValueError('Unmatched reward or warning events')
                for field in ('network', 'rewardCount', 'warningCount', 'action'):
                    changed[field] += trial[field] != base[field]
        print(scene, 'changes in 10 comparisons', dict(changed))


if __name__ == '__main__':
    report_senses(json.loads(Path(sys.argv[1]).read_text(encoding='utf8')))
    report_olfactory(json.loads(Path(sys.argv[2]).read_text(encoding='utf8')))
