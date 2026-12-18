"""Prepare fixed input and readout groups from the FlyWire v783 graph."""

import ast
import csv
import json

import numpy as np
import pyarrow.parquet as pq

from behaviour_rules import CHANNELS, READOUT_SIZE
from compare_stimuli import UPSTREAM, example_neurons


INPUT_SIZE = 20
CONNECTIVITY_COLUMNS = (
    'Presynaptic_Index',
    'Postsynaptic_Index',
    'Excitatory x Connectivity',
)


def _bitter_neurons():
    notebook = json.loads((UPSTREAM / 'figures.ipynb').read_text(encoding='utf-8'))
    for cell in notebook['cells']:
        source = ''.join(cell.get('source', []))
        if cell['cell_type'] != 'code' or 'neu_bitter' not in source:
            continue
        for statement in ast.parse(source).body:
            if isinstance(statement, ast.Assign) and any(
                isinstance(target, ast.Name) and target.id == 'neu_bitter'
                for target in statement.targets
            ):
                return ast.literal_eval(statement.value)
    raise ValueError('Bitter neuron list not found in upstream figures')


def _readout_groups(ids, index_by_id, groups, readout_size=READOUT_SIZE):
    source_channel = np.full(len(ids), -1, dtype=np.int8)
    for channel_index, channel in enumerate(CHANNELS):
        source_channel[[index_by_id[neuron_id] for neuron_id in groups[channel]]] = channel_index

    strengths = np.zeros((len(CHANNELS), len(ids)), dtype=np.int64)
    connectivity = pq.ParquetFile(UPSTREAM / 'Connectivity_783.parquet')
    for batch in connectivity.iter_batches(columns=CONNECTIVITY_COLUMNS, use_threads=False):
        presynaptic, postsynaptic, weights = [column.to_numpy() for column in batch.columns]
        channels = source_channel[presynaptic]
        excitatory_input = (channels >= 0) & (weights > 0)
        np.add.at(
            strengths,
            (channels[excitatory_input], postsynaptic[excitatory_input]),
            weights[excitatory_input],
        )

    readouts = {}
    for channel_index, channel in enumerate(CHANNELS):
        difference = strengths[channel_index] - strengths[1 - channel_index]
        candidates = np.flatnonzero((source_channel < 0) & (difference > 0))
        if len(candidates) < readout_size:
            raise ValueError(f'{channel}: only {len(candidates)} eligible readout neurons')
        order = np.lexsort((ids[candidates], -difference[candidates]))
        readouts[channel] = ids[candidates[order[:readout_size]]].tolist()
    return readouts


def prepare_inputs(readout_size=READOUT_SIZE):
    """Return dictionaries of verified inputs, excluded IDs, and ranked readouts."""
    with (UPSTREAM / 'Completeness_783.csv').open(encoding='utf-8', newline='') as stream:
        rows = csv.reader(stream)
        next(rows)
        ids = np.fromiter((int(row[0]) for row in rows), dtype=np.int64)
    index_by_id = {neuron_id: index for index, neuron_id in enumerate(ids.tolist())}

    source_groups = {'reward': example_neurons(), 'warning': _bitter_neurons()}
    groups, excluded = {}, {}
    for channel in CHANNELS:
        candidates = source_groups[channel]
        if len(candidates) != len(set(candidates)):
            raise ValueError(f'{channel}: duplicate input neuron IDs')
        groups[channel] = [neuron_id for neuron_id in candidates if neuron_id in index_by_id]
        excluded[channel] = [neuron_id for neuron_id in candidates if neuron_id not in index_by_id]
        if len(groups[channel]) != INPUT_SIZE:
            raise ValueError(f'{channel}: expected {INPUT_SIZE} verified inputs, found {len(groups[channel])}')
    if set(groups['reward']).intersection(groups['warning']):
        raise ValueError('Reward and warning input groups overlap')

    return groups, excluded, _readout_groups(ids, index_by_id, groups, readout_size)
