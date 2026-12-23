import ast
import json
import unittest
from pathlib import Path

import open_freight_co2 as o

ROOT = Path(__file__).resolve().parent.parent
EXAMPLES = json.loads((ROOT / 'examples' / 'twelve_types.json').read_text(encoding='utf-8'))


class TwelveTypes(unittest.TestCase):
    def test_hand_calculated_values(self):
        for e in EXAMPLES:
            with self.subTest(e['name']):
                self.assertAlmostEqual(o.calculate(e['shipment'])['totals']['co2e_kg']['wtw'], e['wtw_kg'], places=2)

    def test_every_shipping_type_has_an_example(self):
        used = {(e['shipment']['transport_mode'], e['shipment']['shipping_type']) for e in EXAMPLES}
        self.assertEqual(len(o.SHIPPING_TYPES), 12)
        for mode, stype, _ in o.SHIPPING_TYPES:
            self.assertTrue(any((mode, t) in used for t in stype.split('/')), (mode, stype))


class Rules(unittest.TestCase):
    def wtw(self, **kw):
        return o.calculate(kw)['totals']['co2e_kg']['wtw']

    def test_wtw_is_ttw_plus_wtt(self):
        for e in EXAMPLES:
            t = o.calculate(e['shipment'])['totals']['co2e_kg']
            self.assertAlmostEqual(t['wtw'], t['ttw'] + t['wtt'], places=1)

    def test_chain_is_the_sum_of_its_legs(self):
        legs = [{'mode': 'ROAD', 'distance_km': 100, 'from': 'CN', 'to': 'CN'},
                {'mode': 'SEA', 'distance_km': 20000, 'from': 'CN', 'to': 'NL'},
                {'mode': 'RAIL', 'distance_km': 700, 'from': 'NL', 'to': 'DE'}]
        r = o.calculate({'transport_mode': 'Sea', 'shipping_type': 'FCL', 'legs': legs})
        self.assertAlmostEqual(r['totals']['co2e_kg']['wtw'], sum(x['emissions']['co2e_kg']['wtw'] for x in r['legs']), places=1)

    def test_reefer_is_higher_than_dry(self):
        base = dict(transport_mode='Sea', shipping_type='FCL', distance_km=10000, **{'from': 'CN', 'to': 'NL'})
        self.assertGreater(self.wtw(**base, transport_unit="40'rf"), self.wtw(**base, transport_unit="40'hc"))

    def test_primary_data_beats_the_default(self):
        kw = dict(transport_mode='Sea', shipping_type='FCL', transport_unit="20'st", distance_km=1000)
        self.assertAlmostEqual(self.wtw(**kw, intensity_override={'SEA': 50}), 50.0, places=2)

    def test_errors(self):
        cases = {'distance_required': {'transport_mode': 'Road', 'weight_kg': 1},
                 'weight_required': {'transport_mode': 'Air', 'distance_km': 1000},
                 'invalid_transport_mode': {'transport_mode': 'Pipeline'},
                 'invalid_shipping_type': {'transport_mode': 'Road', 'shipping_type': 'LCL'}}
        for code, s in cases.items():
            with self.subTest(code), self.assertRaises(o.CarbonError) as cm:
                o.calculate(s)
            self.assertEqual(cm.exception.code, code)


class Regions(unittest.TestCase):
    def leg(self, **kw):
        e = o.calculate(kw)['legs'][0]['emissions']
        return e['intensity']['value'], e['intensity']['assumption']

    def test_road_regions(self):
        road = dict(transport_mode='Road', shipping_type='FTL', weight_mt=10, distance_km=500)
        for cc, want in {'DE': (101.0, False), 'BR': (101.0, False), 'EG': (123.22, False), 'TN': (123.22, False), 'IL': (123.22, False),
                         'TR': (101.0, True), 'GE': (101.0, True), 'AU': (101.0, True), 'XX': (101.0, True), None: (101.0, True)}.items():
            with self.subTest(cc):
                self.assertEqual(self.leg(**road, **{'from': cc, 'to': cc}), want)

    def test_rail_regions(self):
        rail = dict(transport_mode='Rail', shipping_type='FWL', weight_mt=10, distance_km=500)
        for cc, tr, want in [('DE', None, (18.4, False)), ('DE', 'electric', (10.8, False)), ('IN', None, (10.6, False)), ('IN', 'average', (10.6, False)),
                             ('US', None, (16.1, False)), ('US', 'electric', (10.8, True)), ('JP', 'electric', (10.8, True)), ('TN', None, (18.4, True))]:
            with self.subTest((cc, tr)):
                self.assertEqual(self.leg(**rail, rail_traction=tr, **{'from': cc, 'to': cc}), want)

    def test_us_port_without_coordinates_is_marked(self):
        sea = dict(transport_mode='Sea', shipping_type='FCL', distance_km=10000, **{'from': 'CN'})
        east, marked = self.leg(**sea, to='US')
        west, exact = self.leg(**sea, to={'country_code': 'US', 'lat': 33.7, 'lng': -118.3})
        self.assertTrue(marked and not exact)
        self.assertNotEqual(east, west)


class BadInput(unittest.TestCase):
    def test_only_carbon_errors(self):
        road = {'transport_mode': 'Road', 'shipping_type': 'FTL', 'weight_kg': 1000, 'distance_km': 100}
        sea = {'transport_mode': 'Sea', 'shipping_type': 'FCL', 'distance_km': 100}
        air = {'transport_mode': 'Air', 'weight_kg': 1000, 'distance_km': 100}
        cases = [None, [], 'x', 5, {**road, 'weight_kg': 10 ** 400}, {**road, 'distance_km': 10 ** 400}, {**road, 'weight_kg': True},
                 {**road, 'weight_kg': b'1'}, {**road, 'weight_kg': float('nan')}, {**road, 'weight_kg': float('inf')}, {**road, 'weight_kg': -1},
                 {**road, 'weight_mt': 1}, {**road, 'from': '\u00c4\u00d6'}, {**road, 'from': 5}, {**road, 'legs': [{'mode': 'ROAD', 'distance_km': 5}]},
                 {'transport_mode': 'Road', 'weight_kg': 1, 'legs': [{'mode': 'AIR', 'distance_km': 500}]}, {'transport_mode': 'Road', 'weight_kg': 1, 'legs': 'x'},
                 {**sea, 'units': 1.9}, {**sea, 'weight_mt': 500000}, {**sea, 'intensity_override': {'SEA': 10 ** 400}}, {**sea, 'intensity_override': [1]},
                 {'transport_mode': 'Sea', 'shipping_type': 'Bulk', 'weight_mt': 60000, 'vessel_dwt': 8000, 'distance_km': 100},
                 {**air, 'distance_km': 50000}, {'transport_mode': 'Road', 'shipping_type': 'FCL', 'transport_unit': "45'hc", 'distance_km': 10}]
        for s in cases:
            with self.subTest(str(s)[:80]), self.assertRaises(o.CarbonError):
                o.calculate(s)


class Offline(unittest.TestCase):
    """The package must stay a pure calculation: no network, no processes, no environment."""

    def test_only_allowed_imports(self):
        allowed = {'json', 'math', 'pathlib', 'sys', 'engine', ''}
        for f in (ROOT / 'open_freight_co2').glob('*.py'):
            for n in ast.walk(ast.parse(f.read_text(encoding='utf-8'))):
                names = [a.name for a in n.names] if isinstance(n, ast.Import) else [n.module or ''] if isinstance(n, ast.ImportFrom) else []
                for name in names:
                    self.assertIn(name, allowed, f'{f.name} imports {name}')
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Name):
                    self.assertNotIn(n.func.id, {'eval', 'exec', 'compile', '__import__', 'open'}, f.name)


if __name__ == '__main__':
    unittest.main()
