"""Compare FlyWire-based decisions with a disconnected network and scene rules."""

import argparse
from datetime import datetime
import json
from pathlib import Path
import subprocess
import sys

from compare_stimuli import ROOT
from behaviour_rules import CHANNELS, MIN_RECRUITED, READOUT_SIZE, SCENES, SEEDS, evaluate


WINDOW_MS = 100
MODES = ('connected', 'disconnected')


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


def run_case(seed, scene, mode, output):
    import numpy as np
    import psutil
    from turn_simulation import FlyWireSimulation, TIME_STEP_MS, event_fingerprint

    protocol = json.loads((output / 'protocol.json').read_text(encoding='utf-8'))
    groups = protocol['input_ids']
    readouts = protocol['readout_ids']
    input_ids = [flywire_id for name in CHANNELS for flywire_id in groups[name]]
    simulation = FlyWireSimulation('cython', input_ids, mode == 'disconnected', output / 'cython-cache')
    if simulation.excluded_input_ids:
        raise RuntimeError(f'Protocol contains absent input IDs: {simulation.excluded_input_ids}')

    window_ticks = round(WINDOW_MS / TIME_STEP_MS)
    # Each channel sees the same sequence of random draws by slot. At equal
    # rates they get the same event times and counts, on different neurons.
    draws = np.random.default_rng(seed).random((window_ticks, len(groups[CHANNELS[0]])))
    rates = SCENES[scene]
    masks = [draws < rate * TIME_STEP_MS / 1000 for rate in rates]
    ticks, slots = np.nonzero(np.concatenate(masks, axis=1))
    template = np.column_stack(np.nonzero(masks[rates.index(max(rates))]))
    events = simulation.run_turn(window_ticks, ticks, slots)
    network_ids = events.network[:, 1]
    fired_ids = np.unique(network_ids)

    peak = getattr(psutil.Process().memory_info(), 'peak_wset', None)
    report = dict(
        seed=seed, scene=scene, mode=mode,
        source_events=len(events.source), source_sha256=event_fingerprint(events.source),
        input_template_sha256=event_fingerprint(template), network_sha256=event_fingerprint(events.network),
        indirect_spikes=int(np.count_nonzero(~np.isin(network_ids, input_ids))),
        reward_count=int(np.count_nonzero(np.isin(fired_ids, readouts['reward']))),
        warning_count=int(np.count_nonzero(np.isin(fired_ids, readouts['warning']))),
        build_seconds=simulation.build_seconds, prepare_seconds=simulation.prepare_seconds,
        run_seconds=events.run_seconds, peak_working_set_mib=peak / 1024**2 if peak is not None else None,
    )
    case = output / f'{seed}-{scene}-{mode}'
    np.savez_compressed(case.with_suffix('.npz'), source=events.source, network=events.network)
    write_json(case.with_suffix('.json'), report)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--case', nargs=3, metavar=('SEED', 'SCENE', 'MODE'), help=argparse.SUPPRESS)
    parser.add_argument('--output', type=Path, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.case:
        seed, scene, mode = args.case
        run_case(int(seed), scene, mode, args.output)
        return

    from behaviour_inputs import prepare_inputs

    output = ROOT / 'runs' / ('behaviour-' + datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
    output.mkdir(parents=True)
    print(f'Results: {output}', flush=True)
    groups, excluded, readouts = prepare_inputs()
    protocol = dict(
        dataset='FlyWire v783', backend='cython', window_ms=WINDOW_MS,
        channels=CHANNELS, seeds=SEEDS, scenes=SCENES,
        readout_size=READOUT_SIZE, min_recruited=MIN_RECRUITED,
        input_ids=groups, excluded_input_ids=excluded, readout_ids=readouts,
    )
    write_json(output / 'protocol.json', protocol)

    records = []

    def run_and_read(seed, scene, mode):
        subprocess.run([
            sys.executable, str(Path(__file__).resolve()), '--case', str(seed), scene, mode,
            '--output', str(output),
        ], check=True, timeout=600)
        record_path = output / f'{seed}-{scene}-{mode}.json'
        records.append(json.loads(record_path.read_text(encoding='utf-8')))

    for seed in SEEDS:
        print(f'Seed {seed}: running four scenes with and without recurrent links', flush=True)
        for scene in SCENES:
            for mode in MODES:
                run_and_read(seed, scene, mode)
    run_and_read(SEEDS[0], 'reward', 'repeat')
    summary = evaluate(records)
    summary.update(protocol=protocol, records=records)
    write_json(output / 'summary.json', summary)
    print(f'Checks: {summary["checks"]}', flush=True)
    if not summary['passed']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
