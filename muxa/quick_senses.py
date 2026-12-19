"""Short odor pulses and nested visual inputs, using one graph and two windows."""
import json
from pathlib import Path
import sys

import numpy as np

from behaviour_inputs import INPUT_SIZE, prepare_inputs
from behaviour_rules import choose_action
from compare_odor_history import SEEDS
from compare_senses import LABELS
from annotation_catalog import catalog
from compare_stimuli import ROOT
from story_server import STIMULUS_HZ, WINDOW_MS
from turn_simulation import FlyWireSimulation, TIME_STEP_MS, event_fingerprint


def main(path):
    history = json.loads(path.read_text(encoding='utf8'))
    odor = list(map(int, history['inputs']))
    candidates = set(map(int, history['candidates']))
    previous = {r['seed']: r for r in history['trials'] if r['scene'] == 'quiet' and r['level'] == 100}
    runs = ROOT / 'runs'
    groups = catalog(runs / 'annotations-783.tsv')['groups']
    descending = {int(k) for label, ids in groups.items() if label.startswith('descending/') for k in ids}
    controls, _, readouts = prepare_inputs()
    base = controls['reward'] + controls['warning']
    available = sorted(set(map(int, groups[LABELS['visual']])) - set(base + odor)
                       - set().union(*readouts.values()))
    visual = np.random.default_rng(786).choice(available, 500, replace=False).tolist()
    inputs = base + odor + visual
    sim = FlyWireSimulation('cython', inputs, False, runs / 'sugar-cache')
    if sim.excluded_input_ids or len(odor) != INPUT_SIZE or len(candidates) != 92:
        raise ValueError('Unexpected sensory inputs or readout')
    import model
    extra = np.flatnonzero(np.isin(sim.flywire_ids, odor + visual))
    sim.neurons.rfc[extra] = model.default_params['t_rfc']
    sim.network.store()
    ticks = round(WINDOW_MS / TIME_STEP_MS)
    print('seed channel size ms events | window: active outside drive, candidates, descending, action')
    for seed in SEEDS[:3]:
        rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
        rng.random((ticks, INPUT_SIZE))  # Skip the original game cue draws.
        odor_draws = rng.random((ticks, INPUT_SIZE))
        visual_draws = rng.random((ticks, len(visual)))
        for channel, size, duration in [('odor', 20, 5), ('odor', 20, 20), ('odor', 20, 100),
                                        ('visual', 20, 100), ('visual', 100, 100), ('visual', 500, 100)]:
            sim.network.restore()
            if channel == 'odor':
                draws, pool, offset = odor_draws, odor, len(base)
            else:
                draws, pool, offset = visual_draws, visual[:size], len(base) + len(odor)
            idx = np.flatnonzero(np.isin(sim.flywire_ids, pool))
            sim.neurons.rfc[idx] = 0 * sim.dt
            mask = draws[:round(duration / TIME_STEP_MS), :size] < STIMULUS_HZ * TIME_STEP_MS / 1000
            t, slots = np.nonzero(mask)
            # One continuous run. The second 100 ms contain no external events.
            events = sim.run_turn(2 * ticks, t, slots + offset)
            results = []
            for window in (0, 1):
                fired = set(events.network[events.network[:, 0] // ticks == window, 1].tolist())
                r, w = (len(fired.intersection(readouts[c])) for c in ('reward', 'warning'))
                results.append((len(fired.difference(pool)), len(fired & candidates),
                                len(fired & descending), choose_action(r, w)))
                if channel == 'odor' and duration == WINDOW_MS:
                    old = previous[seed]
                    expected = old['turns'][window]
                    if (event_fingerprint(events.source) != old['odor'] or len(fired) != expected['active']
                            or results[-1][1:] != (expected['hits'], len(expected['descending']), expected['action'])):
                        raise RuntimeError('Original odor response did not reproduce')
            print(seed, channel, size, duration, len(t), *results, flush=True)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
