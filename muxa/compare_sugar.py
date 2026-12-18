"""Paired FlyWire reward experiment. Does not modify the live story protocol."""
import csv
import json
from datetime import datetime

from compare_stimuli import ROOT, UPSTREAM
from behaviour_inputs import prepare_inputs, _readout_groups
from behaviour_rules import SEEDS, SCENES, choose_action
from annotation_catalog import catalog
from turn_simulation import FlyWireSimulation, TIME_STEP_MS, event_fingerprint
import numpy as np


def main():
    runs = ROOT / 'runs'
    out = runs / datetime.now().strftime('sugar-%Y%m%d-%H%M%S-%f')
    out.mkdir()
    print(out, flush=True)
    old, _, original = prepare_inputs()
    sugar = set(map(int, catalog(runs / 'annotations-783.tsv')['groups']['sensory/gustatory/sugar']))
    replacements = sorted(sugar.difference(old['reward'], *original.values()))
    with (UPSTREAM / 'Completeness_783.csv').open() as stream:
        rows = csv.reader(stream)
        next(rows)
        ids = np.array([int(row[0]) for row in rows])
    index = {x: i for i, x in enumerate(ids)}
    variants = {'original': old}
    pools = {'original': original}
    for label, sequence in [('low', replacements), ('high', replacements[::-1])]:
        candidates = iter(sequence)
        reward = [x if x in sugar else next(candidates) for x in old['reward']]
        variants[label] = dict(old, reward=reward)
        pools[label] = _readout_groups(ids, index, variants[label])
    scenes = dict(SCENES, weak=(75, 150), strong=(150, 75))
    records = []
    for label, groups in variants.items():
        inputs = groups['reward'] + groups['warning']
        for disconnected in (False, True):
            print(label, 'disconnected' if disconnected else 'connected', flush=True)
            sim = FlyWireSimulation('cython', inputs, disconnected, runs / 'sugar-cache')
            if sim.excluded_input_ids:
                raise ValueError('Missing inputs')
            sim.network.store()
            ticks = round(100 / TIME_STEP_MS)
            for seed in SEEDS:
                draws = np.random.default_rng(seed).random((ticks, 20))
                for scene, rates in scenes.items():
                    if disconnected and scene != 'mixed':
                        continue
                    sim.network.restore()
                    masks = [draws < rate * TIME_STEP_MS / 1000 for rate in rates]
                    t, slots = np.nonzero(np.concatenate(masks, axis=1))
                    events = sim.run_turn(ticks, t, slots)
                    fired = events.network[:, 1]
                    indirect = fired[~np.isin(fired, inputs)]
                    if disconnected and len(indirect):
                        raise RuntimeError('Unexpected propagation')
                    counts = {}
                    for name, pool in pools.items():
                        # Never score directly stimulated neurons.
                        a, b = [len(np.intersect1d(indirect, pool[c])) for c in ('reward', 'warning')]
                        counts[name] = [a, b, choose_action(a, b)]
                    records.append(dict(label=label, disconnected=disconnected, seed=seed,
                                        scene=scene, indirect=len(indirect), counts=counts,
                                        template=event_fingerprint(np.column_stack((t, slots))),
                                        network=event_fingerprint(events.network)))
            del sim
            (out / 'results.json').write_text(json.dumps(dict(inputs=variants, pools=pools,
                scenes=scenes, records=records), indent=2), encoding='utf8')


if __name__ == '__main__':
    main()
