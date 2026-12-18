"""Compare warning sensitivity from the same saved network state, outside the game."""
from datetime import datetime
import json

from behaviour_rules import READOUT_SIZE, SEEDS
from compare_history import CUES
from compare_stimuli import ROOT
import story_server as story


GAINS = (0, 0.1, 0.2)


def play(engine, cues, first=1, tension=0, gain=0):
    turns = []
    for number, cue in enumerate(cues, first):
        reward, warning = CUES[cue]
        # Only ambiguous scenes can amplify an existing warning. The engine
        # reuses the same random draws for a given seed and turn number.
        if reward and warning:
            warning *= 1 + gain * tension
        turn = engine.step(dict(reward=reward, warning=warning), number)
        tension = (tension + turn['warningCount'] / READOUT_SIZE) / 2
        turns.append(dict(turn, cue=cue, tension=tension))
    return turns


def main():
    runs = ROOT / 'runs'
    output = runs / datetime.now().strftime('feedback-%Y%m%d-%H%M%S-%f')
    output.mkdir(parents=True)
    print(output, flush=True)
    story.CYTHON_CACHE = runs / 'sugar-cache'
    engine = story.StorySimulation('cython', SEEDS[0])
    network = engine.simulation.network
    network.store('initial')
    trials = []
    for seed in SEEDS:
        engine.seed = seed
        network.restore('initial')
        calm = play(engine, '---M')
        network.restore('initial')
        prefix = play(engine, 'WWW')
        network.store('after_warnings')
        branches = []
        for gain in GAINS:
            network.restore('after_warnings')
            turns = play(engine, 'MMM-R', len(prefix) + 1, prefix[-1]['tension'], gain)
            branches.append(dict(gain=gain, turns=turns))
            print(seed, gain, [(t['rewardCount'], t['warningCount'], t['action'])
                               for t in turns], flush=True)
        baseline = branches[0]['turns']
        if calm[-1]['sourceSha256'] != baseline[0]['sourceSha256']:
            raise RuntimeError('Unmatched mixed input')
        for branch in branches[1:]:
            for control, trial in zip(baseline, branch['turns']):
                if trial['cue'] != 'M' and trial['sourceSha256'] != control['sourceSha256']:
                    raise RuntimeError('Feedback changed a neutral or reward input')
        trials.append(dict(seed=seed, calm=calm, prefix=prefix, branches=branches))
        (output / 'trials.json').write_text(json.dumps(trials, indent=2), encoding='utf8')


if __name__ == '__main__':
    main()
