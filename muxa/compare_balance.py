"""Collect fresh, paired readouts for offline decision rules without touching a game."""
from datetime import datetime
import json

from behaviour_rules import SEEDS
from compare_stimuli import ROOT
import story_server as story


CHECK_SEEDS = (127, 131, 137, 139, 149, 151)
SCENES = (
    (0, 0), (15, 0), (0, 15), (35, 0), (0, 35),
    (65, 0), (0, 65), (100, 0), (0, 100),
    (40, 40), (70, 70), (100, 100),
    (75, 35), (35, 75), (100, 65), (65, 100),
)
# One continuous story. Check recovery after conflict, including direction changes.
STORY = ((0, 35), (0, 100), (0, 100), (0, 0), (70, 70),
         (100, 0), (0, 100), (100, 0), (0, 0), (0, 0))


def main():
    if set(CHECK_SEEDS).intersection(SEEDS):
        raise ValueError('Keep validation seeds separate from calibration')
    runs = ROOT / 'runs'
    output = runs / datetime.now().strftime('balance-%Y%m%d-%H%M%S-%f')
    output.mkdir(parents=True)
    print(output, flush=True)
    story.CYTHON_CACHE = runs / 'sugar-cache'
    engine = story.StorySimulation('cython', CHECK_SEEDS[0])
    network = engine.simulation.network
    network.store()
    trials = []
    for seed in CHECK_SEEDS:
        engine.seed = seed
        for series, scenes in [('isolated', SCENES), ('story', STORY)]:
            for index, (reward, warning) in enumerate(scenes, 1):
                number = 1 if series == 'isolated' else index
                if number == 1:
                    network.restore()
                turn = engine.step(dict(reward=reward / 100, warning=warning / 100), number)
                trials.append(dict(seed=seed, series=series, index=index, turn=turn))
        (output / 'trials.json').write_text(json.dumps(trials, indent=2), encoding='utf8')
        print(seed, len(trials), flush=True)


if __name__ == '__main__':
    main()
