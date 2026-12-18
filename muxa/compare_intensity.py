"""Use the same spikes to compare readout sizes across graded story stimuli."""
from datetime import datetime
import json

import numpy as np

from behaviour_inputs import prepare_inputs
from behaviour_rules import CHANNELS, READOUT_SIZE, SEEDS, choose_action
from compare_stimuli import ROOT
import story_server as story


SIZES = (READOUT_SIZE, 64, 128)
LEVELS = (15, 35, 60, 90, 100)
SCENES = ([(0, 0)] + [(n, 0) for n in LEVELS] + [(0, n) for n in LEVELS]
          + [(n, n) for n in LEVELS] + [(35, 100), (100, 35)])


def main():
    runs = ROOT / 'runs'
    output = runs / datetime.now().strftime('intensity-%Y%m%d-%H%M%S-%f')
    output.mkdir(parents=True)
    print(output, flush=True)
    story.CYTHON_CACHE = runs / 'sugar-cache'
    _, _, pools = prepare_inputs(max(SIZES))
    engine = story.StorySimulation('cython', SEEDS[0])
    sim = engine.simulation
    print(len(sim.flywire_ids), sim.connections, flush=True)
    for channel in CHANNELS:
        if pools[channel][:READOUT_SIZE] != engine.readouts[channel]:
            raise RuntimeError('Expanded pool must include the original ranking')
    sim.network.store()
    trials = []
    for seed in SEEDS:
        engine.seed = seed
        for reward, warning in SCENES:
            sim.network.restore()
            turn = engine.step(dict(reward=reward / 100, warning=warning / 100), 1)
            # Each run starts with an empty monitor. Count unique IDs, not spikes.
            active = np.unique(sim.flywire_ids[sim.monitor.i[:]])
            readings = []
            for size in SIZES:
                r, w = (int(np.isin(pools[c][:size], active).sum()) for c in CHANNELS)
                readings.append(dict(size=size, rewardCount=r, warningCount=w,
                                     action=choose_action(r, w)))
            if any(readings[0][key] != turn[key] for key in ('rewardCount', 'warningCount', 'action')):
                raise RuntimeError('Readout does not reproduce the game')
            trials.append(dict(seed=seed, reward=reward, warning=warning, active=len(active),
                               sourceEvents=turn['sourceEvents'], networkSha256=turn['networkSha256'],
                               readings=readings))
        (output / 'trials.json').write_text(json.dumps(trials, indent=2), encoding='utf8')
        print(seed, len(trials), flush=True)


if __name__ == '__main__':
    main()
