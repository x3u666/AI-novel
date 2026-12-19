"""Paired sensory pulses and silent follow-up windows outside the game."""
import argparse
from datetime import datetime
import json
from pathlib import Path

import numpy as np

from behaviour_inputs import INPUT_SIZE
from behaviour_rules import choose_action
from check_olfactory import validation_samples
from compare_senses import LABELS
from compare_stimuli import ROOT
from story_server import STIMULUS_HZ, WINDOW_MS
from turn_simulation import FlyWireSimulation, TIME_STEP_MS, event_fingerprint


SEEDS = (181, 191, 193, 197, 199)
SCENES = {'quiet': (0, 0), 'reward': (1, 0), 'warning': (0, 1), 'mixed': (1, 1)}
CASES = [(scene, level) for scene in SCENES for level in (0, 100)] + [('quiet', 35)]
WINDOWS = 4


def measure(events, outputs, candidates, readouts):
    fired = set(np.unique(events.network[:, 1]).tolist())
    r, w = (len(fired.intersection(readouts[c])) for c in ('reward', 'warning'))
    times = events.network[np.isin(events.network[:, 1], candidates), 0]
    return dict(rewardCount=r, warningCount=w, action=choose_action(r, w),
                sourceEvents=len(events.source), active=len(fired),
                hits=len(fired.intersection(candidates)), spikes=len(times),
                lastTick=int(times.max()) if len(times) else None,
                **{role: sorted(map(str, fired & pool)) for role, pool in outputs.items()})


def main(path, repeat=False, restore_refractory=False):
    groups, samples, readouts, ids, used = validation_samples(path)
    if len(ids) != 92:
        raise ValueError('Expected the original 92 candidates')
    candidates = sorted(map(int, ids))
    outputs = {role: {int(k) for label, keys in groups.items()
                      if label.startswith(role + '/') for k in keys}
               for role in ('descending', 'motor')}
    # Exclude both discovery samples, the previous validation sample and game cells.
    available = sorted(set(map(int, groups[LABELS['olfactory']])) - used - set(samples['olfactory']))
    odor = np.random.default_rng(785).choice(available, INPUT_SIZE, replace=False).tolist()
    controls = samples['reward'] + samples['warning']
    runs = ROOT / 'runs'
    mode = 'odor-refractory' if restore_refractory else 'odor-repeat' if repeat else 'odor-history'
    out = runs / datetime.now().strftime(mode + '-%Y%m%d-%H%M%S-%f')
    out.mkdir()
    print(out, flush=True)
    sim = FlyWireSimulation('cython', controls + odor, False, runs / 'sugar-cache')
    if sim.excluded_input_ids or set(controls + odor).intersection(candidates):
        raise RuntimeError('Invalid input cells')
    sim.network.store()
    trials = []
    shape = (round(WINDOW_MS / TIME_STEP_MS), INPUT_SIZE)
    probability = STIMULUS_HZ * TIME_STEP_MS / 1000
    empty = np.array([], dtype=np.int64)
    cases = [('quiet', 100)] if repeat or restore_refractory else CASES
    for seed in SEEDS:
        rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
        cue = rng.random(shape) < probability
        draws = rng.random(shape)
        for scene, level in cases:
            sim.network.restore()
            reward, warning = SCENES[scene]
            masks = [cue & bool(reward), cue & bool(warning), draws < probability * level / 100]
            t, slots = np.nonzero(np.concatenate(masks, axis=1))
            events = sim.run_turn(shape[0], t, slots)
            base = events.source[np.isin(events.source[:, 1], controls)]
            extra = events.source[np.isin(events.source[:, 1], odor)]
            turns = [measure(events, outputs, candidates, readouts)]
            if restore_refractory:
                # Only change the 20 extra cells after the matched pulse.
                import model
                idx = np.flatnonzero(np.isin(sim.flywire_ids, odor))
                sim.neurons.rfc[idx] = model.default_params['t_rfc']
            for _ in range(10 if repeat else WINDOWS - 1):
                events = sim.run_turn(shape[0], empty, empty)
                turns.append(measure(events, outputs, candidates, readouts))
            trial = dict(seed=seed, scene=scene, level=level, turns=turns,
                         base=event_fingerprint(base), odor=event_fingerprint(extra))
            if repeat:
                # Branch at the same network time. Replay the exact initial train.
                sim.network.store('before_repeat')
                silent = sim.run_turn(shape[0], empty, empty)
                trial['silent'] = measure(silent, outputs, candidates, readouts)
                sim.network.restore('before_repeat')
                pulse = sim.run_turn(shape[0], t, slots)
                if event_fingerprint(pulse.source) != trial['odor']:
                    raise RuntimeError('Repeat stimulus differs from initial pulse')
                trial['repeated'] = measure(pulse, outputs, candidates, readouts)
            trials.append(trial)
            print(seed, scene, level, [turn['hits'] for turn in turns], flush=True)
        data = dict(mode=mode, candidates=list(map(str, candidates)), inputs=list(map(str, odor)), trials=trials)
        (out / 'trials.json').write_text(json.dumps(data), encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('discovery', type=Path)
    options = parser.add_mutually_exclusive_group()
    options.add_argument('--repeat', action='store_true', help='Branch after ten silent turns')
    options.add_argument('--restore-refractory', action='store_true',
                         help='Reset odor input refractory periods after the pulse')
    args = parser.parse_args()
    main(args.discovery, args.repeat, args.restore_refractory)
