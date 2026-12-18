"""Check paired trials and summarize the latest or specified compare_sugar run."""
from collections import Counter
import json
from pathlib import Path
import sys

from behaviour_rules import SEEDS, SCENES


def report(path):
    data = json.loads(path.read_text(encoding='utf8'))
    records = data['records']
    baseline = path.parents[1] / 'behaviour-20261209-010036-897237' / 'summary.json'
    if baseline.exists():
        archived = json.loads(baseline.read_text(encoding='utf8'))['records']
        hashes = {(r['seed'], r['scene']): r['network_sha256']
                  for r in archived if r['mode'] == 'connected'}
        matches = sum(r['network'] == hashes[r['seed'], r['scene']] for r in records
                      if r['label'] == 'original' and not r['disconnected'] and r['scene'] in SCENES)
        print('Archived network matches', matches, '/', len(hashes))
    for seed in SEEDS:
        for scene in data['scenes']:
            batch = [r for r in records if r['seed'] == seed and r['scene'] == scene]
            expected = Counter((label, off) for label in data['inputs']
                               for off in ([False, True] if scene == 'mixed' else [False]))
            if Counter((r['label'], r['disconnected']) for r in batch) != expected:
                raise ValueError(f'Incomplete trials for {seed} {scene}')
            if len({r['template'] for r in batch}) != 1:
                raise ValueError('Different input templates')
    controls = [r for r in records if r['disconnected']]
    if any(r['indirect'] or any(c != [0, 0, 'wait'] for c in r['counts'].values()) for r in controls):
        raise ValueError('Disconnected control failed')
    print(len(records), 'paired trials including', len(controls), 'silent controls')
    for label in data['inputs']:
        for pool in dict.fromkeys(['original', label]):
            print(label, pool)
            for scene in data['scenes']:
                rows = [r for r in records if r['label'] == label and not r['disconnected']
                        and r['scene'] == scene]
                counts = [r['counts'][pool] for r in rows]
                print(scene, dict(Counter(c[2] for c in counts)),
                      [(c[0], c[1]) for c in counts], 'mean indirect',
                      sum(r['indirect'] for r in rows) / len(rows))


if __name__ == '__main__':
    runs = Path(__file__).resolve().parent / 'runs'
    report(Path(sys.argv[1]) if len(sys.argv) > 1 else max(runs.glob('sugar-2*/results.json')))
