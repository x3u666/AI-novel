"""Pair each original scene with the same scene plus one olfactory sample."""
from datetime import datetime
import json

import numpy as np

from annotation_catalog import catalog
from behaviour_inputs import INPUT_SIZE, prepare_inputs
from behaviour_rules import SEEDS, choose_action
from compare_senses import select_inputs
from compare_stimuli import ROOT
from story_server import STIMULUS_HZ, WINDOW_MS
from turn_simulation import FlyWireSimulation, TIME_STEP_MS, event_fingerprint


def main():
    runs = ROOT / 'runs'
    controls, _, readouts = prepare_inputs()
    groups = catalog(runs / 'annotations-783.tsv')['groups']
    samples = select_inputs(groups, controls, readouts)
    names = ('reward', 'warning', 'olfactory_A', 'olfactory_B')
    inputs = [key for name in names for key in samples[name]]
    out = runs / datetime.now().strftime('olfactory-%Y%m%d-%H%M%S-%f')
    out.mkdir()
    print(out, flush=True)
    sim = FlyWireSimulation('cython', inputs, False, runs / 'sugar-cache')
    if sim.excluded_input_ids:
        raise RuntimeError('Missing olfactory experiment inputs')
    sim.network.store()
    shape = (round(WINDOW_MS / TIME_STEP_MS), INPUT_SIZE)
    probability = STIMULUS_HZ * TIME_STEP_MS / 1000
    records = []
    for seed in SEEDS:
        # Match the game on the two original channels, with independent odor timing.
        rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
        cue = rng.random(shape) < probability
        odor = rng.random(shape) < probability
        empty = np.zeros_like(cue)
        for scene, reward, warning in [('reward', cue, empty), ('warning', empty, cue),
                                       ('mixed', cue, cue)]:
            for sample in ['none', 'A', 'B']:
                sim.network.restore()
                masks = [reward, warning, odor if sample == 'A' else empty,
                         odor if sample == 'B' else empty]
                t, slots = np.nonzero(np.concatenate(masks, axis=1))
                events = sim.run_turn(shape[0], t, slots)
                base = events.source[np.isin(events.source[:, 1], inputs[:2 * INPUT_SIZE])]
                fired = np.unique(events.network[:, 1])
                r, w = (int(np.isin(readouts[c], fired).sum()) for c in ('reward', 'warning'))
                records.append(dict(seed=seed, scene=scene, sample=sample,
                                    base=event_fingerprint(base), network=event_fingerprint(events.network),
                                    active=int(np.sum(~np.isin(fired, inputs))),
                                    rewardCount=r, warningCount=w, action=choose_action(r, w)))
            if len({row['base'] for row in records[-3:]}) != 1:
                raise RuntimeError('The original cue trains changed')
        (out / 'trials.json').write_text(json.dumps(records, indent=2), encoding='utf8')
        print(seed, len(records), flush=True)


if __name__ == '__main__':
    main()
