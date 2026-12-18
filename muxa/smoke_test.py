"""Short, single-process FlyWire v783 run; leaves upstream files untouched."""
import json
import os
from pathlib import Path
import sys
import time
from datetime import datetime

for variable in ('OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS'):
    os.environ[variable] = '1'

ROOT = Path(__file__).resolve().parent
UPSTREAM = ROOT / 'Drosophila_brain_model'
sys.path.insert(0, str(UPSTREAM))

def main():
    import numpy as np
    import pandas as pd
    import pyarrow.parquet as pq
    import psutil
    from brian2 import Network, Hz, ms, prefs, seed
    import model

    # Portable diagnostic backend; compiled backends can be benchmarked later.
    prefs.codegen.target = 'numpy'
    seed(42)
    comp = UPSTREAM / 'Completeness_783.csv'
    con = UPSTREAM / 'Connectivity_783.parquet'
    ids = pd.read_csv(comp, index_col=0).index
    # One sugar-sensing neuron from the authors' example, checked against v783.
    stimulus_id = 720575940624963786
    if stimulus_id not in ids:
        raise ValueError('Example neuron is absent from v783; choose an annotated replacement.')
    metadata = pq.read_metadata(con)
    print(f'Neurons: {len(ids)}; connection rows: {metadata.num_rows}', flush=True)
    out = ROOT / 'runs' / datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    out.mkdir(parents=True)
    params = dict(model.default_params)
    params.update(n_run=1, t_run=20 * ms, r_poi=150 * Hz)
    started = time.perf_counter()
    print('Building full network, one process...', flush=True)
    neu, syn, monitor = model.create_model(comp, con, params)
    inputs, neu = model.poi(neu, [int(ids.get_loc(stimulus_id))], [], params)
    network = Network(neu, syn, monitor, *inputs)
    build_seconds = time.perf_counter() - started
    print(f'Built in {build_seconds:.1f}s; running 20 ms of model time...', flush=True)
    run_started = time.perf_counter()
    network.run(params['t_run'])
    run_seconds = time.perf_counter() - run_started
    np.savez_compressed(out / 'spikes.npz', neuron_index=np.asarray(monitor.i), time_ms=np.asarray(monitor.t / ms))
    memory = psutil.Process().memory_info()
    report = dict(dataset='FlyWire v783', backend='numpy', seed=42,
                  neurons=len(neu), connections=len(syn), stimulus_id=stimulus_id,
                  simulated_ms=20, build_seconds=build_seconds, run_seconds=run_seconds,
                  spike_count=int(monitor.num_spikes),
                  active_neurons=int(np.count_nonzero(np.asarray(monitor.count))),
                  rss_mib=memory.rss / 1024**2,
                  peak_working_set_mib=getattr(memory, 'peak_wset', memory.rss) / 1024**2,
                  python=sys.version)
    (out / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report, indent=2), flush=True)
    print(f'Results: {out}', flush=True)

if __name__ == '__main__':
    main()
