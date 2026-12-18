"""Join FlyWire annotations to the simulation by exact root ID. No network access."""
import csv
import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

from behaviour_inputs import prepare_inputs
from compare_stimuli import UPSTREAM


REVISION = 'a83b2776d60d5764cef36b927f5f9679c16c47a2'
SHA256 = 'b214970b55d2fbe0853bba536fdcb9e28730f4eb7ab06f600491df795da683cd'


def catalog(path):
    with path.open('rb') as data:
        if hashlib.sha256(data.read()).hexdigest() != SHA256:
            raise ValueError('Unexpected annotation SHA-256')
    with (UPSTREAM / 'Completeness_783.csv').open(encoding='utf8', newline='') as data:
        rows = csv.reader(data)
        next(rows)
        model = [int(row[0]) for row in rows]
    ids = set(model)
    if len(model) != len(ids):
        raise ValueError('Duplicate model IDs')
    labels = {}
    with path.open(encoding='utf8', newline='') as data:
        for row in csv.DictReader(data, delimiter='\t'):
            key = int(row['root_id'])
            if key in labels:
                raise ValueError('Duplicate annotation ID')
            labels[key] = '/'.join(row[field] or '-' for field in
                                   ('super_class', 'cell_class', 'cell_sub_class'))
    groups = defaultdict(list)
    for key in model:
        if key in labels:
            groups[labels[key]].append(str(key))  # Avoid rounding IDs in JavaScript.
    inputs, _, readouts = prepare_inputs()
    channels = {
        role: {name: dict(Counter(labels.get(int(key), 'unmatched') for key in keys))
               for name, keys in pools.items()}
        for role, pools in [('inputs', inputs), ('readouts', readouts)]
    }
    return dict(revision=REVISION, sha256=SHA256, model=len(ids), annotations=len(labels),
                matched=len(ids.intersection(labels)), channels=channels,
                model_only=list(map(str, sorted(ids.difference(labels)))),
                annotation_only=list(map(str, sorted(labels.keys() - ids))), groups=groups)


if __name__ == '__main__':
    result = catalog(Path(sys.argv[1]))
    json.dump(result, sys.stdout, sort_keys=True)
