"""Run controlled two-turn histories on the full FlyWire v783 network."""

import argparse
from datetime import datetime
import json
from pathlib import Path
import subprocess
import sys

from compare_stimuli import ROOT, example_neurons
from turn_simulation import FlyWireSimulation, TIME_STEP_MS, event_fingerprint


CONDITIONS = {
    'quiet': (0, 0),
    'stimulated': (0, 150),
    'primed': (150, 150),
    'disconnected': (0, 150),
    'repeat': (150, 150),
}


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')


def run_history(backend, condition, window_ms, stimulus_seed, output):
    import numpy as np
    import psutil

    window_ticks = round(window_ms / TIME_STEP_MS)
    print(f'{backend}/{condition}: building FlyWire v783 and preparing backend', flush=True)
    simulation = FlyWireSimulation(backend, example_neurons(), condition == 'disconnected',
                                   output / 'cython-cache')
    input_count = len(simulation.input_ids)
    if input_count != 20:
        raise RuntimeError(f'Expected the 20 v783 input neurons, found {input_count}')

    turns = []
    event_arrays = {}
    for turn, rate_hz in enumerate(CONDITIONS[condition], start=1):
        print(f'{backend}/{condition}: turn {turn}, {rate_hz} Hz, {window_ms} ms', flush=True)
        state = simulation.state_summary()

        # With one author input per neuron, a PoissonInput draw is Bernoulli(rate * dt).
        # Separate random streams per turn keep the second schedule identical across histories.
        rng = np.random.default_rng(np.random.SeedSequence([stimulus_seed, turn]))
        probability = rate_hz * TIME_STEP_MS / 1000
        planned_ticks, planned_input = np.nonzero(
            rng.random((window_ticks, input_count)) < probability
        )
        events = simulation.run_turn(window_ticks, planned_ticks, planned_input)
        direct = np.isin(events.network[:, 1], simulation.input_ids)
        indirect = events.network[~direct]
        event_arrays[f'turn_{turn}_source'] = events.source
        event_arrays[f'turn_{turn}_network'] = events.network
        turns.append(dict(
            turn=turn, start_ms=(turn - 1) * window_ms, end_ms=turn * window_ms,
            rate_hz=rate_hz, start_state=state, source_events=len(events.source),
            source_sha256=event_fingerprint(events.source),
            input_spikes=int(np.count_nonzero(direct)),
            indirect_spikes=len(indirect),
            active_indirect_neurons=len(np.unique(indirect[:, 1])),
            indirect_sha256=event_fingerprint(indirect),
            network_sha256=event_fingerprint(events.network), run_seconds=events.run_seconds,
        ))

    peak_bytes = getattr(psutil.Process().memory_info(), 'peak_wset', None)
    report = dict(
        backend=backend, condition=condition, dataset='FlyWire v783', seed=stimulus_seed,
        dt_ms=TIME_STEP_MS, neurons=len(simulation.neurons), connections=simulation.connections,
        input_ids=simulation.input_ids.tolist(), excluded_input_ids=simulation.excluded_input_ids,
        build_seconds=simulation.build_seconds, prepare_seconds=simulation.prepare_seconds,
        peak_working_set_mib=peak_bytes / 1024**2 if peak_bytes is not None else None,
        turns=turns,
    )
    np.savez_compressed(output / f'{backend}-{condition}-events.npz', **event_arrays)
    write_json(output / f'{backend}-{condition}.json', report)


def check_histories(reports):
    quiet = reports['quiet']['turns']
    stimulated = reports['stimulated']['turns']
    primed = reports['primed']['turns']
    disconnected = reports['disconnected']['turns']
    repeat = reports['repeat']['turns']
    sham_turns = [*quiet, stimulated[0], disconnected[0]]
    return dict(
        unstimulated_turns_silent=all(
            t['source_events'] == t['input_spikes'] == t['indirect_spikes'] == 0
            for t in sham_turns
        ),
        stimulated_input_fires=stimulated[1]['input_spikes'] > 0,
        activity_propagates=stimulated[1]['indirect_spikes'] > 0,
        disconnected_input_fires=disconnected[1]['input_spikes'] > 0,
        disconnected_has_no_indirect_activity=disconnected[1]['indirect_spikes'] == 0,
        second_input_matches=(stimulated[1]['source_events'] > 0 and len({
            sequence[1]['source_sha256'] for sequence in (stimulated, primed, disconnected, repeat)
        }) == 1),
        start_state_depends_on_first_turn=(
            stimulated[1]['start_state']['sha256'] != primed[1]['start_state']['sha256']
        ),
        second_indirect_response_depends_on_first_turn=(
            stimulated[1]['indirect_sha256'] != primed[1]['indirect_sha256']
        ),
        repeating_history_reproduces_events=all(
            a['source_sha256'] == b['source_sha256'] and a['network_sha256'] == b['network_sha256']
            for a, b in zip(primed, repeat)
        ),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backend', choices=('numpy', 'cython', 'both'), default='numpy')
    parser.add_argument('--window-ms', type=int, default=100, help='Model time per turn (default: 100)')
    parser.add_argument('--seed', type=int, default=42, help='External input seed (default: 42)')
    parser.add_argument('--worker', choices=CONDITIONS, help=argparse.SUPPRESS)
    parser.add_argument('--output', type=Path, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.window_ms <= 0 or args.seed < 0:
        parser.error('window must be positive and seed must be non-negative')
    if args.worker:
        if args.backend == 'both' or args.output is None or not args.output.is_dir():
            parser.error('worker requires a single backend and an existing output directory')
        run_history(args.backend, args.worker, args.window_ms, args.seed, args.output)
        return

    output = ROOT / 'runs' / ('step-' + datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
    output.mkdir(parents=True)
    print(f'Results: {output}', flush=True)
    backends = ('numpy', 'cython') if args.backend == 'both' else (args.backend,)
    summary = {'passed': False, 'backends': {}}
    for backend in backends:
        reports = {}
        for condition in CONDITIONS:
            subprocess.run([
                sys.executable, str(Path(__file__).resolve()), '--worker', condition,
                '--backend', backend, '--window-ms', str(args.window_ms),
                '--seed', str(args.seed), '--output', str(output),
            ], check=True, timeout=600)
            report_path = output / f'{backend}-{condition}.json'
            reports[condition] = json.loads(report_path.read_text(encoding='utf-8'))
        checks = check_histories(reports)
        summary['backends'][backend] = {'checks': checks, 'reports': reports}
        write_json(output / 'summary.json', summary)
        print(f'{backend} checks: {checks}', flush=True)

    passed = all(all(result['checks'].values()) for result in summary['backends'].values())
    if len(backends) == 2:
        numpy_runs = summary['backends']['numpy']['reports']
        cython_runs = summary['backends']['cython']['reports']
        paired = [(a, b) for condition in CONDITIONS
                  for a, b in zip(numpy_runs[condition]['turns'], cython_runs[condition]['turns'])]
        same_stimuli = all(a['source_sha256'] == b['source_sha256'] for a, b in paired)
        summary['backend_comparison'] = dict(
            same_input_events=same_stimuli,
            same_network_events=all(a['network_sha256'] == b['network_sha256'] for a, b in paired),
        )
        passed = passed and same_stimuli
    summary['passed'] = passed
    write_json(output / 'summary.json', summary)
    if not passed:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
