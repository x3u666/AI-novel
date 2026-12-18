"""One reusable Brian network and its per-turn input and output events."""

from dataclasses import dataclass
import hashlib
import sys
from time import perf_counter

from compare_stimuli import UPSTREAM

import numpy as np


TIME_STEP_MS = 0.1


def event_fingerprint(events):
    return hashlib.sha256(events.astype('<i8', copy=False).tobytes()).hexdigest()


@dataclass(frozen=True)
class TurnEvents:
    source: np.ndarray
    network: np.ndarray
    run_seconds: float


class FlyWireSimulation:
    def __init__(self, backend, input_ids, disconnected, cache_dir):
        if backend == 'cython':
            # Brian 2.5.1 imports this helper from its old location in Cython.
            import Cython.Utils
            if not hasattr(Cython.Utils, 'get_cython_cache_dir'):
                from Cython.Build.Cache import get_cython_cache_dir
                Cython.Utils.get_cython_cache_dir = get_cython_cache_dir

        import pandas as pd
        from brian2 import (
            Network, SpikeGeneratorGroup, SpikeMonitor, Synapses, defaultclock, ms, mV, prefs,
        )

        sys.path.insert(0, str(UPSTREAM))
        import model

        # Construct identical graphs before switching to the backend under test.
        prefs.codegen.target = 'numpy'
        if backend == 'cython':
            prefs.codegen.runtime.cython.cache_dir = str(cache_dir)
        defaultclock.dt = TIME_STEP_MS * ms
        self.dt = defaultclock.dt
        self.millivolt = mV

        started = perf_counter()
        completeness = UPSTREAM / 'Completeness_783.csv'
        connectivity = UPSTREAM / 'Connectivity_783.parquet'
        self.flywire_ids = pd.read_csv(completeness, index_col=0).index.to_numpy()
        requested = np.asarray(input_ids, dtype=np.int64)
        input_idx = pd.Index(self.flywire_ids).get_indexer(requested)
        self.excluded_input_ids = requested[input_idx < 0].tolist()
        input_idx = input_idx[input_idx >= 0]
        if not len(input_idx) or len(np.unique(input_idx)) != len(input_idx):
            raise ValueError('Expected a non-empty list of distinct v783 inputs')
        self.input_ids = self.flywire_ids[input_idx]

        params = model.default_params.copy()
        self.rest_voltage = params['v_0']
        self.neurons, recurrent, self.monitor = model.create_model(completeness, connectivity, params)
        self.neurons.rfc[input_idx] = 0 * ms
        self.connections = len(recurrent)
        if disconnected:
            recurrent.w = 0 * mV

        self.source = SpikeGeneratorGroup(len(input_idx), [], [] * ms, name='turn_source')
        drive = Synapses(self.source, self.neurons, on_pre='v_post += jump', name='turn_drive',
                         namespace={'jump': params['w_syn'] * params['f_poi']})
        drive.connect(i=np.arange(len(input_idx)), j=input_idx)
        self.source_monitor = SpikeMonitor(self.source, name='turn_source_monitor')
        self.network = Network(self.neurons, recurrent, self.monitor, self.source, drive, self.source_monitor)
        self.build_seconds = perf_counter() - started

        prefs.codegen.target = backend
        started = perf_counter()
        self.network.run(0 * ms, namespace={})
        self.prepare_seconds = perf_counter() - started

    def state_summary(self):
        membrane = (self.neurons.v[:] - self.rest_voltage) / self.millivolt
        synaptic = self.neurons.g[:] / self.millivolt
        values = np.column_stack((membrane, synaptic)).astype('<f8', copy=False)
        return dict(voltage_away_from_rest=int(np.count_nonzero(np.abs(membrane) > 1e-9)),
                    nonzero_synaptic_state=int(np.count_nonzero(np.abs(synaptic) > 1e-9)),
                    sha256=hashlib.sha256(values.tobytes()).hexdigest())

    def _window_events(self, monitor, cursor, start_tick, window_ticks):
        ticks = np.rint(monitor.t[cursor:] / self.dt).astype(np.int64) - start_tick
        indexes = np.asarray(monitor.i[cursor:], dtype=np.int64)
        if np.any((ticks < 0) | (ticks >= window_ticks)):
            raise RuntimeError('Monitor reported an event outside the current turn')
        order = np.lexsort((indexes, ticks))
        return ticks[order], indexes[order]

    def run_turn(self, window_ticks, planned_ticks, planned_slots):
        start_time = self.network.t
        start_tick = round(start_time / self.dt)
        self.source.set_spikes(planned_slots, start_time + planned_ticks * self.dt, sorted=True)
        source_cursor = self.source_monitor.num_spikes
        output_cursor = self.monitor.num_spikes
        started = perf_counter()
        self.network.run(window_ticks * self.dt, namespace={})
        run_seconds = perf_counter() - started
        if round(self.network.t / self.dt) != start_tick + window_ticks:
            raise RuntimeError('Model time did not advance by exactly one turn')

        ticks, slots = self._window_events(self.source_monitor, source_cursor, start_tick, window_ticks)
        if not (np.array_equal(ticks, planned_ticks) and np.array_equal(slots, planned_slots)):
            raise RuntimeError('Emitted input differs from the planned events')
        source = np.column_stack((ticks, self.input_ids[slots]))
        ticks, indexes = self._window_events(self.monitor, output_cursor, start_tick, window_ticks)
        network = np.column_stack((ticks, self.flywire_ids[indexes]))
        return TurnEvents(source, network, run_seconds)
