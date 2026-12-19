"""Check a frozen descending readout on fresh inputs, seeds and intensities."""
import json
from pathlib import Path
import sys

import numpy as np

from annotation_catalog import catalog
from behaviour_inputs import INPUT_SIZE, prepare_inputs
from compare_senses import LABELS
from compare_stimuli import ROOT
from report_senses import report_senses
from story_server import STIMULUS_HZ, WINDOW_MS
from turn_simulation import FlyWireSimulation, TIME_STEP_MS


def candidate_ids(rows, descending):
    positive = [set(r['active']) for r in rows if r['name'].startswith('olfactory_')]
    other = [r['active'] for r in rows if not r['name'].startswith('olfactory_')]
    if not positive or not other:
        raise ValueError('Both positive and control trials are required')
    return descending.intersection(*positive).difference(*other)


def validation_samples(path):
    data = json.loads(path.read_text(encoding='utf8'))
    report_senses(data)
    runs = ROOT / 'runs'
    annotations = catalog(runs / 'annotations-783.tsv')
    if data['revision'] != annotations['revision']:
        raise ValueError('Annotation revision changed')
    groups = annotations['groups']
    descending = {key for name, ids in groups.items() if name.startswith('descending/') for key in ids}
    rows = [r for r in data['trials'] if not r['disconnected']]
    ids = candidate_ids(rows, descending)
    print('Candidates', len(ids), flush=True)
    if not ids:
        raise ValueError('No common selective descending readout')

    controls, _, readouts = prepare_inputs()
    used = set().union(*readouts.values(), *(map(int, pool) for pool in data['samples'].values()))
    samples = dict(controls)
    rng = np.random.default_rng(784)
    for sense, label in LABELS.items():
        available = sorted(set(map(int, groups[label])) - used)
        samples[sense] = rng.choice(available, INPUT_SIZE, replace=False).tolist()
    return groups, samples, readouts, ids, used


def main(path):
    _, samples, _, ids, _ = validation_samples(path)
    inputs = [key for pool in samples.values() for key in pool]
    sim = FlyWireSimulation('cython', inputs, False, runs / 'sugar-cache')
    if sim.excluded_input_ids or set(inputs).intersection(map(int, ids)):
        raise RuntimeError('Invalid validation inputs')
    import model
    extra = np.flatnonzero(np.isin(sim.flywire_ids, inputs[2 * INPUT_SIZE:]))
    sim.neurons.rfc[extra] = model.default_params['t_rfc']
    sim.network.store()
    shape = (round(WINDOW_MS / TIME_STEP_MS), INPUT_SIZE)
    candidates = list(map(int, ids))
    for seed in (157, 163, 167, 173, 179):
        rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
        draws = rng.random(shape)
        counts = {}
        for i, (name, pool) in enumerate(samples.items()):
            for level in ((15, 35, 65, 100) if name == 'olfactory' else (100,)):
                sim.network.restore()
                if name not in controls:
                    idx = np.flatnonzero(np.isin(sim.flywire_ids, pool))
                    sim.neurons.rfc[idx] = 0 * sim.dt
                t, slots = np.nonzero(draws < STIMULUS_HZ * level / 100 * TIME_STEP_MS / 1000)
                events = sim.run_turn(shape[0], t, slots + i * INPUT_SIZE)
                counts[f'{name}_{level}'] = int(np.isin(candidates, events.network[:, 1]).sum())
        print(seed, counts, flush=True)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
