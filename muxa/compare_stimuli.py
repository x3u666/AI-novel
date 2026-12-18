"""Controlled propagation check; sequential fresh processes limit memory use."""
import argparse
import ast
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import time

for name in ('OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS'):
    os.environ[name] = '1'

ROOT = Path(__file__).resolve().parent
UPSTREAM = ROOT / 'Drosophila_brain_model'
CONDITIONS = ('baseline', 'sugar', 'sugar_disconnected')


def example_neurons():
    notebook = json.loads((UPSTREAM / 'example.ipynb').read_text(encoding='utf-8'))
    for cell in notebook['cells']:
        source = ''.join(cell.get('source', []))
        if cell['cell_type'] == 'code' and source.lstrip().startswith('neu_sugar ='):
            tree = ast.parse(source)
            return ast.literal_eval(tree.body[0].value)
    raise ValueError('Sugar neuron list not found in upstream example')


def worker(condition, out):
    import numpy as np
    import pandas as pd
    import psutil
    from brian2 import Hz, ms, mV, Network, prefs, seed
    sys.path.insert(0, str(UPSTREAM))
    import model

    prefs.codegen.target = 'numpy'
    seed(42)
    comp = UPSTREAM / 'Completeness_783.csv'
    con = UPSTREAM / 'Connectivity_783.parquet'
    ids = pd.read_csv(comp, index_col=0).index
    stimuli = example_neurons()
    missing = [int(n) for n in stimuli if n not in ids]
    if missing:
        print(f'Excluded IDs absent from v783: {missing}; this is not an exact reproduction of v630.', flush=True)
    stimuli = [n for n in stimuli if n in ids]
    if not stimuli:
        raise ValueError('No example input IDs present in v783')
    indices = [int(ids.get_loc(n)) for n in stimuli]
    params = dict(model.default_params)
    params.update(n_run=1, t_run=100 * ms,
                  r_poi=(0 if condition == 'baseline' else 150) * Hz)
    print(f'{condition}: building network; {len(indices)} verified input IDs', flush=True)
    started = time.perf_counter()
    neu, syn, monitor = model.create_model(comp, con, params)
    # Same input neurons and refractory configuration in every condition.
    inputs, neu = model.poi(neu, indices, [], params)
    if condition == 'sugar_disconnected':
        syn.w = 0 * mV
    network = Network(neu, syn, monitor, *inputs)
    build_seconds = time.perf_counter() - started
    print(f'{condition}: simulating 100 ms', flush=True)
    started = time.perf_counter()
    network.run(params['t_run'])
    run_seconds = time.perf_counter() - started
    counts = np.asarray(monitor.count)
    indirect_mask = np.ones(len(neu), dtype=bool)
    indirect_mask[indices] = False
    active_indirect = np.flatnonzero((counts > 0) & indirect_mask)
    ordered = sorted(active_indirect, key=lambda i: (-int(counts[i]), int(i)))
    memory = psutil.Process().memory_info()
    report = dict(condition=condition, dataset='FlyWire v783', seed=42,
                  backend='numpy', simulated_ms=100, input_rate_hz=int(params['r_poi'] / Hz),
                  input_ids=[int(n) for n in stimuli], excluded_input_ids=missing,
                  neurons=len(neu), connections=len(syn),
                  spike_count=int(monitor.num_spikes), active_neurons=int(np.count_nonzero(counts)),
                  input_spikes=int(counts[indices].sum()),
                  indirect_spikes=int(counts[indirect_mask].sum()),
                  active_indirect_neurons=len(active_indirect),
                  top_indirect=[dict(flywire_id=int(ids[i]), spikes=int(counts[i])) for i in ordered[:10]],
                  build_seconds=build_seconds, run_seconds=run_seconds,
                  peak_working_set_mib=getattr(memory, 'peak_wset', memory.rss) / 1024**2)
    np.savez_compressed(out / f'{condition}-spikes.npz',
                        flywire_id=ids.to_numpy()[np.asarray(monitor.i)],
                        time_ms=np.asarray(monitor.t / ms))
    (out / f'{condition}.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report, indent=2), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--condition', choices=CONDITIONS)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.condition:
        if args.output is None or not args.output.is_dir():
            parser.error('--condition requires an existing --output directory')
        worker(args.condition, args.output)
        return
    out = ROOT / 'runs' / ('comparison-' + datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
    out.mkdir(parents=True)
    for condition in CONDITIONS:
        subprocess.run([sys.executable, str(Path(__file__).resolve()),
                        '--condition', condition, '--output', str(out)], check=True, timeout=300)
    reports = [json.loads((out / f'{name}.json').read_text()) for name in CONDITIONS]
    baseline, sugar, disconnected = reports
    checks = dict(baseline_silent=baseline['spike_count'] == 0,
                  stimulus_drives_inputs=sugar['input_spikes'] > 0,
                  activity_reaches_other_neurons=sugar['indirect_spikes'] > 0,
                  disconnected_inputs_fire=disconnected['input_spikes'] > 0,
                  disconnected_has_no_indirect_activity=disconnected['indirect_spikes'] == 0)
    summary = dict(checks=checks, passed=all(checks.values()), reports=reports,
                   limitation='One seed, 100 ms; propagation check, not a learning or behavioral validation.')
    (out / 'summary.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
    print(f'Checks: {checks}\nResults: {out}', flush=True)
    if not summary['passed']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
