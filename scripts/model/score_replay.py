"""Export causal M3 probabilities for the offline Replay evaluation."""

import argparse
import json
from pathlib import Path

import numpy as np

from bikeflow_model import LABEL_COLUMN, TARGETS
from bikeflow_model.data import load_split
from bikeflow_model.forecaster import ForecasterService, Sigmoid, predict_target, sha256


def score_replay(data_root, split, out=None, frozen_config=None):
    models = data_root / 'models'
    source = models / 'forecaster_v0_m3/manifest.json'
    if split == 'test':
        config_path = (
            frozen_config or models / 'forecaster_final/evaluation_config.json'
        )
        config = json.loads(config_path.read_text(encoding='utf-8'))
        if config.get('split') != 'test':
            raise ValueError('evaluation configuration must designate the test split')
        source = Path(config['forecaster_manifest'])
        if sha256(source) != config['forecaster_manifest_sha256']:
            raise ValueError('the frozen forecaster manifest changed')

    service = ForecasterService(source.parent, None)
    if not service.models:
        raise ValueError(f'cannot load {source}: {service.errors[0]}')
    provenance = dict(split=split, forecaster_manifest_sha256=sha256(source))
    if split == 'test':
        calibration = load_split(data_root, ['calibration'])
        calibrators = {}
        for target, model in service.models.items():
            label = LABEL_COLUMN[target]
            labeled = calibration.dropna(subset=[label])
            raw = predict_target(
                model, labeled, service.columns, service.categories, calibrated=False
            )
            model.calibrator = Sigmoid.fit(raw, labeled[label])
            calibrators[target] = dict(
                rows=len(labeled), a=model.calibrator.a, b=model.calibrator.b
            )
        provenance.update(
            frozen_config_sha256=sha256(config_path),
            calibration_split='calibration',
            calibrators=calibrators,
        )

    features = load_split(data_root, [split], with_labels=False)
    scores = features[
        ['row_id', 'station_id', 'request_time', 'horizon_minutes']
    ].copy()
    if scores.empty or scores['row_id'].duplicated().any():
        raise ValueError(
            f'{split} features must contain unique row IDs and at least one row'
        )
    for target in TARGETS:
        p = predict_target(
            service.models[target], features, service.columns, service.categories
        )
        if not np.isfinite(p).all() or not ((0 <= p) & (p <= 1)).all():
            raise ValueError(f'invalid {target} probabilities for {split}')
        scores[f'p_{target}_unavailable'] = p

    out = out or models / (
        'forecaster_final/predictions_test.parquet'
        if split == 'test'
        else 'forecaster_v0_m3/tune_predictions.parquet'
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    scores.to_parquet(out, index=False)
    provenance.update(rows=len(scores), scores_sha256=sha256(out))
    out.with_suffix('.json').write_text(
        json.dumps(provenance, indent=2) + '\n', encoding='utf-8'
    )
    return out, provenance


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-root', required=True, type=Path)
    parser.add_argument('--split', required=True, choices=['tune', 'test'])
    parser.add_argument('--out', type=Path)
    parser.add_argument(
        '--frozen-config',
        type=Path,
        help='settings produced by evaluate.py --freeze-from',
    )
    args = parser.parse_args()
    out, provenance = score_replay(
        args.data_root, args.split, args.out, args.frozen_config
    )
    print(json.dumps(dict(out=str(out), **provenance), indent=2))


if __name__ == '__main__':
    main()
