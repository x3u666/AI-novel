"""Verify matched pulses, then compare the old decision with the sensory readout."""
import json
from pathlib import Path
import sys

from behaviour_rules import choose_action
from compare_odor_history import CASES, SCENES, SEEDS, WINDOWS


def verify_turn(turn, ids, silent=False):
    if silent and turn['sourceEvents']:
        raise ValueError('External input during silence')
    if len(ids.intersection(turn['descending'])) != turn['hits'] or turn['spikes'] < turn['hits']:
        raise ValueError('Invalid candidate count')
    if bool(turn['hits']) != bool(turn['spikes']) or (turn['lastTick'] is None) != (turn['hits'] == 0):
        raise ValueError('Inconsistent spike timing')
    if turn['action'] != choose_action(turn['rewardCount'], turn['warningCount']):
        raise ValueError('Invalid game action')


def checked_rows(data, mode='odor-history'):
    if data.get('mode', mode) != mode:
        raise ValueError('Wrong experiment mode')
    repeat = mode == 'odor-repeat'
    ids = set(data['candidates'])
    if len(ids) != 92 or ids.intersection(data['inputs']):
        raise ValueError('Invalid readout')
    cases = CASES if mode == 'odor-history' else [('quiet', 100)]
    expected = {(seed, scene, level) for seed in SEEDS for scene, level in cases}
    rows = {}
    for row in data['trials']:
        key = row['seed'], row['scene'], row['level']
        if key in rows or key not in expected or len(row['turns']) != (11 if repeat else WINDOWS):
            raise ValueError(f'Unexpected trial {key}')
        for i, turn in enumerate(row['turns']):
            verify_turn(turn, ids, silent=i > 0)
        if bool(row['turns'][0]['sourceEvents']) != (row['scene'] != 'quiet' or row['level'] > 0):
            raise ValueError('Missing stimulus or unexpected input')
        if repeat:
            verify_turn(row['silent'], ids, silent=True)
            verify_turn(row['repeated'], ids)
            if row['repeated']['sourceEvents'] != row['turns'][0]['sourceEvents']:
                raise ValueError('Repeat pulse size changed')
        rows[key] = row
    if rows.keys() != expected:
        raise ValueError('Incomplete trials')
    return rows


def span(values):
    return min(values), max(values)


def report(history, repeat, refractory):
    rows = checked_rows(history)
    long = checked_rows(repeat, 'odor-repeat')
    restored = checked_rows(refractory, 'odor-refractory')
    if any(not (history[key] == repeat[key] == refractory[key]) for key in ('candidates', 'inputs')):
        raise ValueError('Cell sets changed between runs')
    for seed in SEEDS:
        pulse = rows[seed, 'quiet', 100]
        if rows[seed, 'quiet', 35]['base'] != pulse['base']:
            raise ValueError('Unexpected game input in the weaker pulse')
        extended = long[seed, 'quiet', 100]
        if extended['turns'][:WINDOWS] != pulse['turns'] or extended['odor'] != pulse['odor']:
            raise ValueError('Repeat run does not reproduce the original windows')
        control = restored[seed, 'quiet', 100]
        if control['turns'][0] != pulse['turns'][0] or control['odor'] != pulse['odor']:
            raise ValueError('Refractory control does not reproduce the original pulse')
        for scene in SCENES:
            pair = rows[seed, scene, 100]
            if pair['base'] != rows[seed, scene, 0]['base'] or pair['odor'] != pulse['odor']:
                raise ValueError('Mismatched paired inputs')
    for scene, level in CASES:
        group = [rows[seed, scene, level]['turns'] for seed in SEEDS]
        print(scene, level, 'hits per window', [span([t['hits'] for t in batch]) for batch in zip(*group)])
        if level:
            changes = [sum(turn['action'] != rows[seed, scene, 0]['turns'][i]['action']
                           for seed, turn in zip(SEEDS, batch))
                       for i, batch in enumerate(zip(*group))]
            print('  changed actions', changes)
    for i, batch in enumerate(zip(*(row['turns'] for row in long.values()))):
        print('window', i, 'any / half', sum(t['hits'] > 0 for t in batch),
              sum(t['hits'] >= 46 for t in batch), 'hits', span([t['hits'] for t in batch]))
    for row in long.values():
        print(row['seed'], 'silent / repeated (hits, spikes, descending, motor)',
              [(t['hits'], t['spikes'], len(t['descending']), len(t['motor']))
               for t in (row['silent'], row['repeated'])])
    for role in ('descending', 'motor'):
        only_repeat = set.intersection(*(set(r['repeated'][role]) for r in long.values()))
        only_repeat.difference_update(*(r['silent'][role] for r in long.values()))
        print(role, 'active in every repeat and no silent controls', len(only_repeat))
    print('Restored refractory period, hits per window',
          [span([t['hits'] for t in batch]) for batch in zip(*(r['turns'] for r in restored.values()))])


if __name__ == '__main__':
    report(*(json.loads(Path(path).read_text(encoding='utf8')) for path in sys.argv[1:]))
