"""Story decisions and paired evaluation for the FlyWire behaviour experiment."""

import numpy as np

CHANNELS = ('reward', 'warning')
SCENES = {
    'quiet': (0, 0),
    'reward': (150, 0),
    'warning': (0, 150),
    'mixed': (150, 150),
}
SEEDS = (101, 103, 107, 109, 113)
READOUT_SIZE = 32
MIN_RECRUITED = 3

# Mean active counts from compare_intensity.py, using 32 cells per channel.
LEVELS = (0, 15, 35, 60, 90, 100)
REWARD_COUNTS = (0, 8.4, 20.4, 26.4, 29.6, 30)
WARNING_COUNTS = (0, 2.8, 6.2, 14.6, 24.8, 28)

_ACTIONS = ('wait', 'approach', 'withdraw')
_EXPECTED_ACTIONS = {'quiet': 'wait', 'reward': 'approach', 'warning': 'withdraw'}
_PAIRED_MODES = ('connected', 'disconnected')
_MIN_PASSING_SEEDS = 4
_REPEAT_SEED = 101


def choose_action(reward_count, warning_count):
    """Original binary turns must replay with their original decision rule."""
    if reward_count >= MIN_RECRUITED and reward_count > warning_count:
        return 'approach'
    if warning_count >= MIN_RECRUITED and warning_count > reward_count:
        return 'withdraw'
    return 'wait'


def calibrated_decision(reward, warning, margin=10):
    """Return both the action and the exact scores used for the comparison."""
    interest = np.interp(reward, REWARD_COUNTS, LEVELS)
    anxiety = np.interp(warning, WARNING_COUNTS, LEVELS)
    action = 'wait'
    if reward >= 10 and interest - anxiety > margin:
        action = 'approach'
    elif warning >= 10 and anxiety - interest > margin:
        action = 'withdraw'
    return action, dict(reward=float(interest), warning=float(anxiety))


def calibrated_action(reward, warning, margin=10):
    return calibrated_decision(reward, warning, margin)[0]


def stimulus_levels(intensity, tension):
    reward = intensity['reward'] / 100
    warning = intensity['warning'] / 100
    boost = 0.1 * tension if reward and warning else 0
    return (reward, warning * (1 + boost)), boost


def baseline_action(rates):
    reward_rate, warning_rate = rates
    if reward_rate and not warning_rate:
        return 'approach'
    if warning_rate and not reward_rate:
        return 'withdraw'
    return 'wait'


def _record_action(record):
    return choose_action(record['reward_count'], record['warning_count'])


def evaluate(records):
    """Evaluate one complete matrix of paired histories and one repeat."""
    expected_pairs = {
        (seed, scene, mode)
        for seed in SEEDS
        for scene in SCENES
        for mode in _PAIRED_MODES
    }
    repeat_key = (_REPEAT_SEED, 'reward', 'repeat')
    by_condition = {
        (record['seed'], record['scene'], record['mode']): record for record in records
    }
    complete_records = (
        len(by_condition) == len(records)
        and by_condition.keys() == expected_pairs | {repeat_key}
    )
    complete_pairs = expected_pairs <= by_condition.keys()

    rows = []
    by_scene = {}
    for scene, rates in SCENES.items():
        expected_action = _EXPECTED_ACTIONS.get(scene)
        rule_action = baseline_action(rates)
        scene_rows = []
        for seed in SEEDS:
            connected = by_condition.get((seed, scene, 'connected'))
            disconnected = by_condition.get((seed, scene, 'disconnected'))
            if connected is None or disconnected is None:
                continue
            action = _record_action(connected)
            disconnected_action = _record_action(disconnected)
            scene_rows.append(dict(
                seed=seed, scene=scene, action=action, disconnected_action=disconnected_action,
                baseline_action=rule_action, matches_baseline=action == rule_action,
                changes_when_disconnected=action != disconnected_action,
                same_source=connected['source_sha256'] == disconnected['source_sha256'],
                indirect_spikes=connected['indirect_spikes'],
                disconnected_indirect_spikes=disconnected['indirect_spikes'],
                expected_action=expected_action,
                matches_expected=action == expected_action if expected_action else None,
            ))
        rows.extend(scene_rows)
        by_scene[scene] = dict(
            seeds=len(scene_rows), baseline_action=rule_action, expected_action=expected_action,
            actions={action: sum(row['action'] == action for row in scene_rows)
                     for action in _ACTIONS},
            baseline_matches=sum(row['matches_baseline'] for row in scene_rows),
            changes_when_disconnected=sum(row['changes_when_disconnected'] for row in scene_rows),
            expected_action_matches=sum(row['matches_expected'] is True for row in scene_rows)
            if expected_action else None,
        )

    original = by_condition.get((_REPEAT_SEED, 'reward', 'connected'))
    repeat = by_condition.get(repeat_key)
    checks = dict(
        complete_records=complete_records,
        paired_sources_match=complete_pairs and all(row['same_source'] for row in rows),
        reward_warning_templates_match=complete_pairs and all(
            len({by_condition[seed, scene, mode]['input_template_sha256']
                 for scene in ('reward', 'warning') for mode in _PAIRED_MODES}) == 1
            for seed in SEEDS
        ),
        quiet_always_waits=by_scene['quiet']['actions']['wait'] == len(SEEDS),
        disconnected_silent_and_waits=complete_pairs and all(
            row['disconnected_indirect_spikes'] == 0 and row['disconnected_action'] == 'wait'
            for row in rows
        ),
        reward_expected_action=by_scene['reward']['expected_action_matches'] >= _MIN_PASSING_SEEDS,
        reward_changes_with_connections=by_scene['reward']['changes_when_disconnected']
        >= _MIN_PASSING_SEEDS,
        warning_expected_action=by_scene['warning']['expected_action_matches'] >= _MIN_PASSING_SEEDS,
        warning_changes_with_connections=by_scene['warning']['changes_when_disconnected']
        >= _MIN_PASSING_SEEDS,
        repeat_matches=original is not None and repeat is not None and all(
            original[field] == repeat[field]
            for field in ('source_sha256', 'input_template_sha256', 'network_sha256')
        ) and _record_action(original) == _record_action(repeat),
    )
    return dict(passed=all(checks.values()), checks=checks, rows=rows, by_scene=by_scene)
