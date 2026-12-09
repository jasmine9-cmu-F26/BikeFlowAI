"""Street directions for an already selected route."""

from functools import lru_cache
import json
import math
import os
import ssl
from threading import Lock
import time
from urllib.request import Request, urlopen

import certifi

from .core import distance

DEMO_URL = 'https://valhalla1.openstreetmap.de/route'
_request_lock = Lock()
_last_request = 0.0


class DirectionsUnavailable(Exception):
    pass


def decode_shape(encoded):
    """Decode a Valhalla polyline6 into Leaflet's [latitude, longitude] pairs."""
    values = []
    number = bits = 0
    for char in encoded:
        chunk = ord(char) - 63
        if not 0 <= chunk < 64 or bits > 30:
            raise ValueError('invalid route shape')
        number |= (chunk & 31) << bits
        if chunk & 32:
            bits += 5
            continue
        values.append(~(number >> 1) if number & 1 else number >> 1)
        number = bits = 0
    if bits or len(values) < 4 or len(values) % 2:
        raise ValueError('incomplete route shape')
    shape = []
    lat = lon = 0
    for dlat, dlon in zip(values[::2], values[1::2]):
        lat, lon = lat + dlat, lon + dlon
        if abs(lat) > 90_000_000 or abs(lon) > 180_000_000:
            raise ValueError('route shape out of bounds')
        shape.append([lat / 1_000_000, lon / 1_000_000])
    return shape


def meters(km):
    value = float(km)
    if not math.isfinite(value) or value < 0:
        raise ValueError('invalid route distance')
    return round(value * 1000)


@lru_cache(maxsize=128)
def street_leg(url, costing, start, end):
    global _last_request
    payload = {
        'locations': [dict(zip(('lat', 'lon'), point)) for point in (start, end)],
        'costing': costing,
        'units': 'kilometers',
        'language': 'en-US',
        'shape_format': 'polyline6',
    }
    request = Request(url, data=json.dumps(payload).encode(), headers={
        'Content-Type': 'application/json',
        'User-Agent': 'BikeFlowAI (github.com/jasmine9-cmu-F26/BikeFlowAI)',
        'X-Client-Id': 'BikeFlowAI',
    })
    context = ssl.create_default_context(cafile=certifi.where())
    try:
        if url == DEMO_URL:
            # Keep the shared demo service to one request per second per process.
            with _request_lock:
                delay = 1 - (time.monotonic() - _last_request)
                if delay > 0:
                    time.sleep(delay)
                _last_request = time.monotonic()
        with urlopen(request, timeout=5, context=context) as response:
            leg = json.loads(response.read(1_000_001))['trip']['legs'][0]
        steps = [
            dict(instruction=step['instruction'], meters=meters(step['length']))
            for step in leg['maneuvers']
        ]
        if not steps or any(not isinstance(s['instruction'], str) or not s['instruction'].strip()
                            for s in steps):
            raise ValueError('missing directions')
        return dict(shape=decode_shape(leg['shape']), meters=meters(leg['summary']['length']), steps=steps)
    except (OSError, ValueError, KeyError, IndexError, TypeError, OverflowError) as exc:
        raise DirectionsUnavailable from exc


def trip_directions(origin, destination, dropoff, pickup=None):
    url = os.environ.get('BIKEFLOW_DIRECTIONS_URL') or DEMO_URL
    legs = [
        ('ride', 'bicycle', pickup or origin, dropoff),
        ('destination_walk', 'pedestrian', dropoff, destination),
    ]
    if pickup is not None:
        legs.insert(0, ('pickup_walk', 'pedestrian', origin, pickup))
    result = []
    for phase, costing, start, end in legs:
        if distance(start, end) < 1:
            directions = dict(shape=[], meters=0, steps=[])
        else:
            directions = street_leg(url, costing, (start['lat'], start['lon']),
                                    (end['lat'], end['lon']))
        result.append(dict(phase=phase, **directions))
    return result
