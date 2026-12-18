"""Stimulate disjoint sensory samples on the local v783 graph, outside the game."""
from datetime import datetime
import gc
import json

import numpy as np

from annotation_catalog import catalog
from behaviour_inputs import INPUT_SIZE, prepare_inputs
from behaviour_rules import SEEDS, choose_action
from compare_stimuli import ROOT
from story_server import STIMULUS_HZ, WINDOW_MS
from turn_simulation import FlyWireSimulation, TIME_STEP_MS, event_fingerprint


LABELS = {
    'visual': 'sensory/visual/-',
    'olfactory': 'sensory/olfactory/-',
    'auditory': 'sensory/mechanosensory/auditory',
    'wind_gravity': 'sensory/mechanosensory/wind_gravity',
}


def select_inputs(groups, controls, readouts):
    used = set().union(*controls.values(), *readouts.values())
    rng = np.random.default_rng(783)
    samples = dict(controls)
    for sense, label in LABELS.items():
        candidates = sorted(set(map(int, groups[label])) - used)
        selected = rng.choice(candidates, 2 * INPUT_SIZE, replace=False).tolist()
        samples[sense + '_A'] = selected[:INPUT_SIZE]
        samples[sense + '_B'] = selected[INPUT_SIZE:]
        used.update(selected)
    return samples


def main():
    runs = ROOT / 'runs'
    annotations = catalog(runs / 'annotations-783.tsv')
    controls, _, readouts = prepare_inputs()
    groups = annotations['groups']
    samples = select_inputs(groups, controls, readouts)
    inputs = [key for ids in samples.values() for key in ids]
    downstream = {role: set(int(key) for name, ids in groups.items()
                            if name.startswith(role + '/') for key in ids)
                  for role in ('descending', 'motor')}
    out = runs / datetime.now().strftime('senses-%Y%m%d-%H%M%S-%f')
    out.mkdir()
    print(out, flush=True)
    trials = []
    ticks = round(WINDOW_MS / TIME_STEP_MS)
    for disconnected in (False, True):
        sim = FlyWireSimulation('cython', inputs, disconnected, runs / 'sugar-cache')
        if sim.excluded_input_ids:
            raise RuntimeError('Missing sensory inputs')
        # Keep the game's 40 input cells. Only the extra sample being stimulated
        # gets a zero refractory period; other sensory cells retain their default.
        import model
        extra = np.flatnonzero(np.isin(sim.flywire_ids, inputs[2 * INPUT_SIZE:]))
        sim.neurons.rfc[extra] = model.default_params['t_rfc']
        sim.network.store()
        for seed in SEEDS[:1] if disconnected else SEEDS:
            rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
            t, slots = np.nonzero(rng.random((ticks, INPUT_SIZE)) < STIMULUS_HZ * TIME_STEP_MS / 1000)
            for i, (name, ids) in enumerate(samples.items()):
                sim.network.restore()
                if name not in controls:
                    idx = np.flatnonzero(np.isin(sim.flywire_ids, ids))
                    sim.neurons.rfc[idx] = 0 * sim.dt
                events = sim.run_turn(ticks, t, slots + i * INPUT_SIZE)
                fired = events.network[:, 1]
                indirect = fired[~np.isin(fired, inputs)]
                active = set(np.unique(indirect).tolist())
                if disconnected and active:
                    raise RuntimeError('Propagation with zero weights')
                r, w = (len(active.intersection(readouts[c])) for c in ('reward', 'warning'))
                trials.append(dict(name=name, seed=seed, disconnected=disconnected,
                                   template=event_fingerprint(np.column_stack((t, slots))),
                                   network=event_fingerprint(events.network),
                                   spikes=len(indirect), active=sorted(map(str, active)),
                                   rewardCount=r, warningCount=w, action=choose_action(r, w),
                                   **{role: len(active & pool) for role, pool in downstream.items()}))
            data = dict(revision=annotations['revision'], trials=trials,
                        samples={k: list(map(str, v)) for k, v in samples.items()})
            (out / 'trials.json').write_text(json.dumps(data), encoding='utf8')
            print(disconnected, seed, [len(row['active']) for row in trials[-len(samples):]], flush=True)
        del sim
        gc.collect()


if __name__ == '__main__':
    main()
