"""Load audited feature/label tables and convert them into model matrices.

Only `model_feature_columns` from the committed schema become model inputs.
Labels are joined on row_id for fitting/scoring only.
"""
from __future__ import annotations

import json
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

from . import ZONE

PROJECT = Path(__file__).resolve().parents[3]
SCHEMA_PATH = PROJECT / 'reports/final_pipeline_audit/features/feature_schema.json'
LABEL_KEEP = ['row_id', 'target_time', 'target_offset_seconds', 'bike_unavailable', 'dock_unavailable']


def load_schema(path: Path = SCHEMA_PATH) -> dict:
    return json.loads(Path(path).read_text(encoding='utf-8'))


def feature_columns(schema: dict | None = None) -> list[str]:
    return list((schema or load_schema())['model_feature_columns'])


def pipeline_root(data_root: Path) -> Path:
    return Path(data_root) / 'processed/final_pipeline_v1'


def load_split(data_root: Path, splits: list[str], schema: dict | None = None, *, with_labels=True) -> pd.DataFrame:
    """Read the requested partitions, optionally without opening any label files."""
    schema = schema or load_schema()
    root = pipeline_root(data_root)
    feats = feature_columns(schema)
    keep = ['row_id', 'split', 'request_time'] + [c for c in feats if c not in ('station_id', 'horizon_minutes')]
    def partitions(kind):
        paths = []
        for split in splits:
            parts = sorted((root / kind).glob(f'*_{split}.parquet'))
            if not parts:
                raise FileNotFoundError(f'no {kind} parts for split {split} under {root}')
            paths.extend(str(part) for part in parts)
        return paths

    columns = ['f.station_id', 'f.horizon_minutes', *('f.' + c for c in keep)]
    tables = 'read_parquet(?) f'
    parameters = [partitions('features')]
    if with_labels:
        columns.extend('l.' + c for c in LABEL_KEEP if c != 'row_id')
        tables += ' JOIN read_parquet(?) l USING (row_id)'
        parameters.append(partitions('labels'))
    marks = ','.join('?' for _ in splits)
    query = (
        f"SELECT {', '.join(columns)} FROM {tables} "
        f"WHERE f.split IN ({marks}) ORDER BY f.request_time, f.station_id, f.horizon_minutes"
    )
    with duckdb.connect() as con:
        con.execute('SET threads=4')
        df = con.execute(query, [*parameters, *splits]).df()
    return add_derived(df)


def add_derived(df: pd.DataFrame) -> pd.DataFrame:
    """Columns derived only from request time and horizon (known at decision time)."""
    df = df.copy()
    target = pd.to_datetime(df['request_time'] + df['horizon_minutes'].astype(np.int64) * 60, unit='s', utc=True).dt.tz_convert(ZONE)
    df['target_weekday'] = target.dt.day_of_week.astype(np.int16)
    df['target_hour'] = target.dt.hour.astype(np.int16)
    request = pd.to_datetime(df['request_time'], unit='s', utc=True).dt.tz_convert(ZONE)
    df['service_day'] = request.dt.strftime('%Y-%m-%d')
    return df


def to_matrix(df: pd.DataFrame, columns: list[str], station_categories: list[str]) -> pd.DataFrame:
    """Numeric LightGBM matrix: native NaN kept, booleans as 0/1, station as train-fit category."""
    out = pd.DataFrame(index=df.index)
    for name in columns:
        col = df[name]
        if name == 'station_id':
            out[name] = pd.Categorical(col, categories=station_categories)
        elif col.dtype == object or str(col.dtype) == 'boolean':
            out[name] = pd.to_numeric(col.map({True: 1.0, False: 0.0}), errors='coerce').astype(float)
        else:
            out[name] = col.astype(float)
    return out
