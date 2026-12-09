"""Directions API checks using an offline Valhalla response."""

import io
import json
import unittest
from unittest.mock import patch
from urllib.error import URLError

from fastapi.testclient import TestClient

from backend import directions
from backend.main import app, planner


def station_point(station_id):
    station = planner.by_id[station_id]
    return {key: station[key] for key in ('lat', 'lon')}


class DirectionsTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        directions.street_leg.cache_clear()
        self.addCleanup(directions.street_leg.cache_clear)
        self.addCleanup(self.client.close)
        self.request = dict(origin='chicago:14', destination='chicago:21',
                            pickup=station_point('chicago:14'),
                            dropoff=station_point('chicago:23'))

    def test_routes_the_chosen_dock_and_keeps_the_original_destination(self):
        reply = {'trip': {'legs': [{
            'summary': {'length': 0.15},
            'shape': '_p~iF~ps|U_ulLnnqC_mqNvxq`@',
            'maneuvers': [{'instruction': 'Turn right onto the bike path.', 'length': 0.15}],
        }]}}
        with patch.dict('os.environ', {'BIKEFLOW_DIRECTIONS_URL': 'https://routing.example/route'}):
            with patch.object(directions, 'urlopen', side_effect=lambda *_a, **_kw: io.BytesIO(json.dumps(reply).encode())) as upstream:
                response = self.client.post('/directions', json=self.request)
        self.assertEqual(response.status_code, 200, response.text)
        zero_walk, ride, final_walk = response.json()['legs']
        self.assertEqual(zero_walk, dict(phase='pickup_walk', shape=[], meters=0, steps=[]))
        self.assertEqual(ride['shape'], [[3.85, -12.02], [4.07, -12.095], [4.3252, -12.6453]])
        self.assertEqual(ride['steps'], [dict(instruction='Turn right onto the bike path.', meters=150)])
        self.assertEqual((ride['phase'], final_walk['phase']), ('ride', 'destination_walk'))
        requests = [json.loads(call.args[0].data) for call in upstream.call_args_list]
        self.assertEqual([(p['costing'], p['locations']) for p in requests], [
            ('bicycle', [self.request['pickup'], self.request['dropoff']]),
            ('pedestrian', [self.request['dropoff'], station_point('chicago:21')]),
        ])

    def test_directions_for_return_replan_begin_with_riding(self):
        with patch.object(directions, 'street_leg', return_value=dict(shape=[], meters=1, steps=[])) as upstream:
            response = self.client.post('/directions', json=dict(self.request, pickup=None))
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([leg['phase'] for leg in response.json()['legs']], ['ride', 'destination_walk'])
        self.assertEqual(upstream.call_args_list[0].args[1], 'bicycle')

    def test_outside_service_area_is_rejected_without_routing(self):
        with patch.object(directions, 'street_leg') as upstream:
            response = self.client.post('/directions', json=dict(self.request, origin=dict(lat=0, lon=0)))
        self.assertEqual(response.status_code, 422)
        upstream.assert_not_called()

    def test_provider_outage_returns_a_directions_error(self):
        with patch.dict('os.environ', {'BIKEFLOW_DIRECTIONS_URL': 'https://routing.example/route'}):
            with patch.object(directions, 'urlopen', side_effect=URLError('offline')):
                response = self.client.post('/directions', json=self.request)
        self.assertEqual(response.status_code, 502)
        self.assertIn('Street directions are unavailable', response.json()['detail']['error'])
