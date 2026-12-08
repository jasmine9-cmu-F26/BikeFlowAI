"""Production routing must serve the UI and initialize the mounted Replay API."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

os.environ['BIKEFLOW_LIVE'] = '0'

from fastapi.testclient import TestClient
from backend.main import app as api
from backend.web import create_app
from tests.test_app_api import BASE


class ProductionWeb(unittest.TestCase):
    def test_single_origin_ui_api_and_replay(self):
        with TemporaryDirectory() as directory:
            dist = Path(directory)
            (dist / 'index.html').write_text('<html>BikeFlow demo</html>', encoding='utf-8')
            with TestClient(create_app(dist)) as client:
                self.assertIn('BikeFlow demo', client.get('/').text)
                self.assertEqual(client.get('/api/health').status_code, 200)
                response = client.post('/api/plan', json=BASE)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()['status'], 'ok')
                self.assertEqual(client.get('/api/not-an-endpoint').status_code, 404)
                self.assertEqual(client.get('/missing.js').status_code, 404)
                provider = api.state.providers
            self.assertTrue(provider.stop.is_set())
