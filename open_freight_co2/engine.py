"""Freight CO2e per ISO 14083 and the GLEC Framework: activity based, well-to-wheel.

emissions = activity x intensity
  activity  = cargo mass (t) x distance (km)  -> t km
            = TEU x distance (km)             -> TEU km (sea FCL)
  intensity = g CO2e per t km or TEU km, WTW = TTW + WTT

Pure calculation: standard library only, no network access, no keys, no telemetry.
You supply the distance. See docs/METHODOLOGY.md.
"""
import json
import math
from pathlib import Path

DATA = json.loads((Path(__file__).parent / 'data' / 'factors.json').read_text(encoding='utf-8'))
FACTOR_SET, METHOD = DATA['factor_set'], DATA['method']
F, LANES = DATA['factors'], DATA['container_trade_lanes']
GLEC = 'GLEC Framework v3.2, Module 2 §3'

# Country groups used to pick a trade lane or a regional factor.
_NEA = set('CN HK MO TW KR KP JP MN'.split())
_SEA = set('VN TH SG MY ID PH KH MM BN LA TL'.split())
_MEI = set('AE SA QA KW BH OM IQ IR YE JO IN PK BD LK MV'.split())
_MED = set('IT GR TR MT CY IL LB SY LY TN DZ SI HR ME AL BA MC BG RO UA GE PS'.split())
_NEU = set('GB IE NL BE DE PT PL DK NO SE FI EE LV LT IS FO GL'.split())
_NA = set('US CA'.split())
_LAT = set(('MX GT BZ HN SV NI CR PA CO VE GY SR GF EC PE BO BR PY UY AR CL CU JM HT DO PR BS BB TT AG DM GD KN LC VC '
            'AW CW SX KY TC VG VI GP MQ BQ').split())
_OCE = set('AU NZ PG FJ NC PF SB VU WS TO KI MH FM PW GU NR TV CK NU'.split())
_AFR = set(('EG MA MR SN GM GW GN SL LR CI GH TG BJ NG CM GQ GA CG CD AO NA ZA MZ MG MU RE TZ KE SO DJ ER SD SS '
            'CV ST KM SC YT SH ET UG RW BI MW ZM ZW BW LS SZ NE ML BF TD CF').split())

# On two seas or two continents: Asia and Africa for road, not covered by the European rail defaults.
_MED_ASIA_AFR = set('DZ TN LY IL LB SY PS'.split())
# European road and rail defaults apply here without an assumption.
_EUROPE = (_NEU | _MED | set('FR ES AT CH CZ SK HU RS MK LU LI BY MD RU XK AD SM VA'.split())) - _MED_ASIA_AFR - {'TR', 'GE'}


def sea_region(cc, lat=None, lng=None):
    """Port country (+ coordinates for countries on two seas) -> CCWG region code."""
    cc = (cc or '').upper()
    if not cc:
        return None
    if cc == 'FR':
        return 'MED' if lat is not None and lat < 44.5 else 'NEU'
    if cc == 'ES':
        return 'NEU' if lat is not None and lat > 42.8 else 'MED'
    if cc == 'EG':
        return 'MED' if lat is None or lat > 30.5 else 'AFR'
    if cc == 'MA':
        return 'MED' if lng is not None and lng > -6.0 else 'AFR'
    if cc == 'RU':
        if lng is not None and lng > 100:
            return 'NEA'
        return 'MED' if lat is not None and lat < 48 else 'NEU'
    if cc in ('US', 'CA'):
        return 'NAW' if lng is not None and lng < -100 else 'NAE'
    for reg, s in (('NEA', _NEA), ('SEA', _SEA), ('MEI', _MEI), ('MED', _MED), ('NEU', _NEU), ('LAT', _LAT), ('OCE', _OCE), ('AFR', _AFR)):
        if cc in s:
            return reg
    return None


def trade_lane(ra, rb):
    """Two CCWG regions -> LANES key (None when a region is unknown: industry average then)."""
    if not ra or not rb:
        return None
    asia, eu, na = {'NEA', 'SEA'}, {'MED', 'NEU'}, {'NAE', 'NAW'}
    p = {ra, rb}
    if p <= asia:
        return 'intra_nea' if p == {'NEA'} else 'intra_sea' if p == {'SEA'} else 'sea_nea'
    if p & asia:
        x = (p - asia).pop()
        return {'MED': 'asia_med', 'NEU': 'asia_neu', 'MEI': 'asia_mei', 'AFR': 'asia_africa', 'NAE': 'asia_nae',
                'NAW': 'asia_naw', 'LAT': 'asia_lat', 'OCE': 'asia_oce'}[x]
    if p <= eu:
        return 'intra_neu' if p == {'NEU'} else 'intra_med' if p == {'MED'} else 'neu_med'
    if p & eu:
        e = (p & eu).pop() if len(p & eu) == 1 else 'NEU'
        x = (p - eu).pop()
        if x in na:
            return {('MED', 'NAE'): 'med_nae', ('MED', 'NAW'): 'med_naw', ('NEU', 'NAE'): 'neu_nae', ('NEU', 'NAW'): 'neu_naw'}[(e, x)]
        return {'AFR': 'eu_africa', 'LAT': 'eu_lat', 'MEI': 'eu_mei', 'OCE': 'eu_oce'}[x]
    if p <= na:
        return 'intra_na'
    if p & na:
        x = (p - na).pop()
        return {'LAT': 'na_lat', 'MEI': 'na_mei', 'AFR': 'na_africa', 'OCE': 'na_oce'}[x]
    if p == {'MEI'}:
        return 'intra_mei'
    if p == {'AFR'}:
        return 'intra_africa'
    if p == {'LAT'}:
        return 'intra_lat'
    if p == {'LAT', 'AFR'}:
        return 'lat_africa'
    return 'other'


BULK_CLASSES = ((30000, 'sea_bulk_10_35k'), (55000, 'sea_bulk_35_60k'), (90000, 'sea_bulk_60_100k'),
                (180000, 'sea_bulk_100_200k'))  # assumption: cargo t -> smallest common class that lifts it
BULK_DWT = ((10000, 'sea_bulk_0_10k'), (35000, 'sea_bulk_10_35k'), (60000, 'sea_bulk_35_60k'), (100000, 'sea_bulk_60_100k'),
            (200000, 'sea_bulk_100_200k'))  # vessel_dwt sent by the client -> GLEC Table 14 class


def bulk_key(mass_t, dwt=None):
    if dwt:
        return next((k for lim, k in BULK_DWT if dwt < lim), 'sea_bulk_200k'), False
    return next((k for lim, k in BULK_CLASSES if mass_t <= lim), 'sea_bulk_200k'), True


def road_region(cc):
    cc = (cc or '').upper()
    if cc in ('US', 'CA', 'MX'):
        return 'NA'
    if cc == 'CN':
        return 'CN'
    if cc == 'IN':
        return 'IN'
    if cc in _NEA | _SEA | _MEI | _AFR | _MED_ASIA_AFR or cc in set('AF KZ KG TJ TM UZ AZ AM'.split()):
        return 'ASIA_AFR'
    if cc in _OCE:
        return 'OCE'
    return 'EU_SA' if cc in _EUROPE | _LAT else 'OTHER'


ROAD_ASIA_AFRICA_UPLIFT = 1.22  # GLEC v3.2 §3 road: Asia (except China, India) and Africa, vehicles > 3.5 t
REEFER_UPLIFT = 1.12            # GLEC v3.2 §3: temperature controlled road (> 3.5 t) and rail freight, +12%
LWL_UPLIFT = 1.25               # assumption: part wagon load, lower wagon utilisation
RAIL_FTL_FACTOR = 0.90          # assumption: block train runs fuller than a single wagon mix
AIR_GCD_UPLIFT_KM = 95.0        # GLEC: great circle + 95 km per flight
AIR_SHORT_HAUL_KM = 1500.0      # GLEC v3.2 Table 1: short haul under 1,500 km

CONTAINERS = {  # canonical unit -> (TEU, tare t, default cargo t, reefer)
    "20'st": (1.0, 2.3, 10.0, False), "40'st": (2.0, 3.75, 20.0, False), "40'hc": (2.0, 3.9, 20.0, False),
    "45'hc": (2.25, 4.8, 22.5, False), "20'rf": (1.0, 3.0, 10.0, True), "40'rf": (2.0, 4.8, 20.0, True),
}
CONTAINER_CODES = {'20ST': "20'st", '40ST': "40'st", '40HC': "40'hc", '45HC': "45'hc", '20RF': "20'rf", '40RF': "40'rf",
                   '20GP': "20'st", '40GP': "40'st", '40HQ': "40'hc", '20DV': "20'st", '40DV': "40'st"}
MAX_CONTAINER_T = 36.0  # sanity limit, the maximum gross mass of an ISO container
RORO_UNITS = {'TRUCK': 30.0, 'TRAILER': 25.0, 'LORRY': 18.0, 'VAN': 3.0, 'CAR': 1.5, 'PLANT': 20.0}  # gross t per unit
ULD_UNITS = ('AKE', 'PMC', 'PAG')
TYPES = {
    'Sea': {'FCL': 'FCL', 'LCL': 'LCL', 'BULK': 'Bulk', 'RORO': 'RoRo'},
    'Air': {'AIRCARGO': 'Aircargo', 'ULD': 'ULD'},
    'Road': {'FTL': 'FTL', 'LTL': 'LTL', 'FCL': 'FCL'},
    'Rail': {'FCL': 'FCL', 'FWL': 'FWL', 'FTL': 'FTL', 'LWL': 'LWL'},
}
MODES = {'SEA': 'Sea', 'OCEAN': 'Sea', 'AIR': 'Air', 'ROAD': 'Road', 'RAIL': 'Rail'}
class CarbonError(Exception):
    """Invalid input. `code` is stable, `message` is for people."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code, self.message = code, message


def _up(v):
    return None if v in (None, '') else str(v).strip().upper()


def container_unit(v):
    s = _up(v)
    if not s:
        return None
    s = s.replace("'", '').replace('’', '').replace(' ', '')
    if s in CONTAINER_CODES:
        return CONTAINER_CODES[s]
    for k in CONTAINERS:
        if k.replace("'", '').upper() == s:
            return k
    return None


def hierarchy(b):
    """Shipment -> (mode, shipping_type, unit)."""
    raw_mode, raw_type = _up(b.get('transport_mode')), _up(b.get('shipping_type'))
    if raw_type:
        raw_type = {'RO-RO': 'RORO', 'AIR-CARGO': 'AIRCARGO', 'AIR CARGO': 'AIRCARGO', 'GENERAL': 'AIRCARGO'}.get(raw_type, raw_type)
    if raw_mode:
        mode = MODES.get(raw_mode)
        if not mode:
            raise CarbonError('invalid_transport_mode', 'transport_mode must be one of Sea, Air, Road, Rail.')
        if raw_type and raw_type not in TYPES[mode]:
            raise CarbonError('invalid_shipping_type', f"shipping_type for {mode} must be one of {', '.join(TYPES[mode].values())}.")
        stype = TYPES[mode][raw_type] if raw_type else {'Sea': 'FCL', 'Air': 'Aircargo', 'Road': 'FTL', 'Rail': 'FCL'}[mode]
    else:
        raise CarbonError('invalid_transport_mode', 'Send transport_mode (Sea, Air, Road, Rail) and shipping_type.')
    unit = None
    raw_unit = b.get('transport_unit')
    if stype == 'FCL':
        unit = container_unit(raw_unit or '40HC')
        if mode == 'Road' and unit == "45'hc":
            raise CarbonError('invalid_transport_unit', "Road FCL accepts 20'st, 40'st, 40'hc, 20'rf, 40'rf.")
        if not unit:
            raise CarbonError('invalid_transport_unit', "Container must be one of 20'st, 40'st, 40'hc, 45'hc, 20'rf, 40'rf (20ST, 40HC... also accepted).")
    elif stype == 'RoRo':
        unit = (_up(raw_unit) or 'TRUCK')
        if unit not in RORO_UNITS:
            raise CarbonError('invalid_transport_unit', f"RoRo unit must be one of {', '.join(x.title() for x in RORO_UNITS)}.")
        unit = unit.title()
    elif stype == 'ULD':
        unit = _up(raw_unit) or 'PMC'
        if unit not in ULD_UNITS:
            raise CarbonError('invalid_transport_unit', 'ULD must be one of AKE, PMC, PAG.')
    return mode, stype, unit


def _num(b, k, lo, hi):
    v = b.get(k)
    if v in (None, ''):
        return None
    try:
        if not isinstance(v, (int, float, str)) or isinstance(v, bool):
            raise TypeError
        x = float(v)
    except (TypeError, ValueError, OverflowError):
        raise CarbonError('invalid_' + k, f'{k} must be a number.')
    if not (lo <= x <= hi):
        raise CarbonError('invalid_' + k, f'{k} must be between {lo:g} and {hi:g}.')
    return x


def cargo(b, mode, stype, unit):
    """Cargo mass and units for the activity. Returns dict with mass_t, teu, units, mass_basis."""
    count = _num(b, 'units', 1, 10000) or 1
    if count != int(count):
        raise CarbonError('invalid_units', 'units must be a whole number.')
    count = int(count)
    w_kg = _num(b, 'weight_kg', 0.1, 1e9)
    w_t = _num(b, 'weight_mt', 0.0001, 1e7)
    if w_kg is not None and w_t is not None:
        raise CarbonError('conflicting_weight', 'Send weight_kg or weight_mt, not both.')
    mass = w_t if w_t is not None else (w_kg / 1000.0 if w_kg is not None else None)
    out = {'units': count, 'teu': None, 'tare_t': 0.0, 'reefer': False, 'unit': unit}
    if stype == 'FCL':
        teu, tare, dflt, reefer = CONTAINERS[unit]
        out.update(teu=teu * count, tare_t=tare * count, reefer=reefer)
        if mass is None:
            mass, basis = dflt * count, f'default {dflt:g} t cargo per container (GLEC)'
        elif mass > MAX_CONTAINER_T * count:
            raise CarbonError('invalid_weight', f'Cargo is over {MAX_CONTAINER_T:g} t per container. Check the weight or the number of units.')
        else:
            basis = 'declared'
    elif stype == 'RoRo':
        if mass is None:
            mass, basis = RORO_UNITS[unit.upper()] * count, f'default {RORO_UNITS[unit.upper()]:g} t per {unit.lower()} (gross)'
        else:
            basis = 'declared'
    else:
        if mass is None:
            raise CarbonError('weight_required', f'{mode}-{stype} needs weight_kg (or weight_mt for Bulk).')
        basis = 'declared'
        vol = _num(b, 'volume_cbm', 0.001, 1e6)
        if mode == 'Air' and vol:
            # CO2e uses actual mass. Chargeable weight is a billing rule, returned for reference only.
            out['chargeable_kg'] = round(max(mass * 1000.0, vol * 1e6 / 6000.0), 1)
    out.update(mass_t=round(mass, 4), mass_basis=basis)
    return out


def haversine_km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371.0088 * 2 * math.asin(math.sqrt(h))


def _cc(pl):
    return ((pl or {}).get('country_code') or '').upper() or None


def lane_factor(frm, to, reefer, per_tonne=False):
    """Sea container intensity for a port pair: CCWG trade lane if both ends map to a region, else industry average."""
    ra = sea_region(_cc(frm), (frm or {}).get('lat'), (frm or {}).get('lng'))
    rb = sea_region(_cc(to), (to or {}).get('lat'), (to or {}).get('lng'))
    lk = trade_lane(ra, rb)
    if not lk:
        base = F['sea_container_reefer_teu' if reefer else 'sea_container_teu']
        f, key = dict(base), 'sea_container_reefer_teu' if reefer else 'sea_container_teu'
    else:
        ln = LANES[lk]
        name, table, vals = ln['label'], ln['glec_table'], ln['reefer' if reefer else 'dry']
        wtw, ttw = vals['wtw'], vals['ttw']
        f = {'g': wtw, 'unit': 'TEU km', 'ttw': round(ttw / wtw, 3), 'label': f"Container ship, {name} ({'reefer' if reefer else 'dry'})",
             'src': f"{GLEC}, Table {table}, trade lane {name}, {'Reefer' if reefer else 'Dry'}"}
        key = f"sea_lane_{lk}_{'reefer' if reefer else 'dry'}"
    if per_tonne:
        f = {**f, 'g': round(f['g'] / 10.0, 3), 'unit': 't km', 'label': f['label'] + ', per tonne (10 t per TEU)', 'src': f['src'] + ' / 10 t per TEU'}
        key += '_tkm'
    return key, f, lk


def pick_factor(leg_mode, mode, stype, c, opts, gcd_km=None, frm=None, to=None):
    """-> (factor_id, factor dict, notes, multiplier). Region comes from the leg ends (country_code, lat, lng)."""
    notes, mult = [], 1.0
    reefer = bool(c.get('reefer'))
    if leg_mode == 'SEA':
        if stype in ('FCL', 'LCL') or mode != 'Sea':
            key, f, lk = lane_factor(frm, to, reefer, per_tonne=(stype != 'FCL'))
            if lk:
                notes.append('trade lane ' + LANES[lk]['label'])
            else:
                notes.append('trade lane unknown: industry average used')
            if lk and any(_cc(p) in ('US', 'CA') and (p or {}).get('lng') is None for p in (frm, to)):
                notes.append('US or Canada port without coordinates: East Coast assumed')
            return key, f, notes, mult
        if stype == 'Bulk':
            if opts.get('vessel_dwt') and c['mass_t'] > opts['vessel_dwt']:
                raise CarbonError('invalid_vessel_dwt', 'The cargo is heavier than vessel_dwt.')
            key, assumed = bulk_key(c['mass_t'], opts.get('vessel_dwt'))
            f = dict(F[key], assumption=assumed)
            return key, f, notes, mult
        key = 'sea_vehicle_carrier' if (c.get('unit') or '').upper() == 'CAR' else 'sea_roro'
        return key, F[key], notes, mult
    if leg_mode == 'RIVER':
        key = 'river_container' if stype == 'FCL' else 'river'
        return key, F[key], notes, mult
    if leg_mode == 'AIR':
        d = gcd_km or 0
        hl = 'short' if d < AIR_SHORT_HAUL_KM else 'long'
        ac = opts.get('aircraft')
        key = f'air_{hl}' + (f'_{ac}' if ac in ('freighter', 'belly') else '')
        return key, F[key], notes, mult
    if leg_mode == 'ROAD':
        reg = road_region(_cc(frm) or _cc(to))
        part = stype == 'LTL' or (mode != 'Road' and stype in ('LCL', 'Aircargo', 'ULD', 'LWL'))
        if reg == 'NA':
            key = 'road_na_reefer' if reefer else 'road_na_fcl' if stype == 'FCL' else 'road_na_ltl' if part else 'road_na_ftl'
            return key, F[key], notes, mult
        if reg == 'CN':
            key = 'road_cn_ltl' if part else 'road_cn_ftl'
        elif reg == 'IN':
            key = 'road_in_ltl' if part else 'road_in_ftl'
        else:
            key = 'road_fcl' if stype == 'FCL' else 'road_ltl' if part else 'road_ftl'
            if reg == 'ASIA_AFR':
                mult *= ROAD_ASIA_AFRICA_UPLIFT
                notes.append(f'Asia / Africa road x{ROAD_ASIA_AFRICA_UPLIFT:g} (GLEC)')
            elif reg == 'OCE':
                notes.append('no GLEC road default for Oceania: Europe values used')
            elif reg == 'OTHER':
                notes.append('no GLEC road default matched to this country: Europe values used' if _cc(frm) or _cc(to) else 'no GLEC road region without a country: Europe values used')
        if reefer:
            mult *= REEFER_UPLIFT
            notes.append(f'temperature controlled x{REEFER_UPLIFT:g} (GLEC)')
        return key, F[key], notes, mult
    if leg_mode == 'RAIL':
        cc = _cc(frm) or _cc(to)
        tr = opts.get('rail_traction')
        if cc in ('US', 'CA', 'MX') and tr != 'electric':
            key = 'rail_na'
        elif cc == 'IN' and not tr:
            key = 'rail_in'
        else:
            base = 'rail_container' if stype == 'FCL' else 'rail'
            key = f"{base}_{tr if tr in ('electric', 'diesel') else 'average'}"
            if cc not in _EUROPE:
                notes.append('no GLEC rail default for this case: Europe values used' if cc else 'no GLEC rail region without a country: Europe values used')
        if reefer:
            mult *= REEFER_UPLIFT
            notes.append(f'temperature controlled x{REEFER_UPLIFT:g} (GLEC)')
        return key, F[key], notes, mult
    raise CarbonError('internal', f'no factor for {leg_mode}')


def leg_emissions(leg_mode, km, mode, stype, c, opts, gcd_km=None, frm=None, to=None):
    key, f, notes, mult = pick_factor(leg_mode, mode, stype, c, opts, gcd_km, frm, to)
    g = f['g'] * mult
    if leg_mode == 'RAIL' and mode == 'Rail' and stype == 'LWL':
        g *= LWL_UPLIFT
        notes.append(f'part wagon x{LWL_UPLIFT:g}')
    if leg_mode == 'RAIL' and mode == 'Rail' and stype == 'FTL':
        g *= RAIL_FTL_FACTOR
        notes.append(f'block train x{RAIL_FTL_FACTOR:g}')
    if f['unit'] == 'TEU km':
        activity, unit = c['teu'] * km, 'TEU km'
    else:
        mass = c['mass_t'] + (c['tare_t'] if leg_mode in ('ROAD', 'RAIL') and stype == 'FCL' else 0.0)
        activity, unit = mass * km, 't km'
    override = (opts.get('intensity_override') or {}).get(leg_mode)
    if override is not None:
        g, notes = float(override), ['intensity override (primary data)']
    wtw = activity * g / 1000.0
    ttw = wtw * f['ttw']
    assumed = bool(f.get('assumption')) or any(n.startswith(('part wagon', 'block train', 'no GLEC', 'US or Canada port')) for n in notes)
    return {
        'activity': round(activity, 1), 'activity_unit': unit,
        'intensity': {'value': round(g, 3), 'unit': f'g CO2e / {unit}', 'class': f['label'], 'source': f['src'] if override is None else 'client primary data',
                      'factor_id': key, 'assumption': assumed if override is None else False},
        'co2e_kg': {'wtw': round(wtw, 2), 'ttw': round(ttw, 2), 'wtt': round(wtw - ttw, 2)},
        'notes': notes,
    }


def sum_legs(legs):
    w = sum(l['emissions']['co2e_kg']['wtw'] for l in legs)
    t = sum(l['emissions']['co2e_kg']['ttw'] for l in legs)
    return {'wtw': round(w, 2), 'ttw': round(t, 2), 'wtt': round(w - t, 2)}


# The 12 shipping types. Rail FWL and FTL are one type with two load patterns.
SHIPPING_TYPES = (
    ('Sea', 'FCL', 'Full container load'), ('Sea', 'LCL', 'Less than container load'),
    ('Sea', 'Bulk', 'Dry bulk'), ('Sea', 'RoRo', 'Roll-on/roll-off'),
    ('Air', 'Aircargo', 'General air cargo'), ('Air', 'ULD', 'Unit load device'),
    ('Road', 'FTL', 'Full truck load'), ('Road', 'LTL', 'Part load / groupage'),
    ('Road', 'FCL', 'Container trucking'), ('Rail', 'FCL', 'Container by rail'),
    ('Rail', 'FWL/FTL', 'Full wagon (FWL) or block train (FTL)'), ('Rail', 'LWL', 'Less than wagon load'),
)
LEG_MODES = ('SEA', 'AIR', 'ROAD', 'RAIL', 'RIVER')


def _options(b):
    rt = str(b.get('rail_traction') or '').strip().lower() or None
    if rt not in (None, 'average', 'electric', 'diesel'):
        raise CarbonError('invalid_rail_traction', 'rail_traction must be average, electric or diesel.')
    ac = str(b.get('aircraft') or '').strip().lower() or None
    if ac not in (None, 'unknown', 'freighter', 'belly'):
        raise CarbonError('invalid_aircraft', 'aircraft must be unknown, freighter or belly.')
    ov = b.get('intensity_override') or {}
    if not isinstance(ov, dict) or any(k not in LEG_MODES for k in ov):
        raise CarbonError('invalid_intensity_override', 'intensity_override is an object like {"SEA": 61.5}.')
    return {'rail_traction': None if rt == 'average' else rt, 'aircraft': None if ac == 'unknown' else ac,
            'vessel_dwt': _num(b, 'vessel_dwt', 100, 500000),
            'intensity_override': {k: _num(ov, k, 0, 1e6) for k in ov}}


def _point(p):
    if p is None:
        return {}
    if isinstance(p, str):
        p = {'country_code': p}
    if not isinstance(p, dict):
        raise CarbonError('invalid_point', 'from / to is a country code or {"country_code", "lat", "lng"}.')
    cc = str(p.get('country_code') or '').strip().upper()
    if cc and not (len(cc) == 2 and cc.isascii() and cc.isalpha()):
        raise CarbonError('invalid_point', 'country_code must be a two-letter ISO 3166 code.')
    return {'country_code': cc or None, 'lat': _num(p, 'lat', -90, 90), 'lng': _num(p, 'lng', -180, 180)}


def calculate(shipment):
    """CO2e of one shipment. Send distance_km for a single leg, or legs=[{mode, distance_km, from, to}, ...]."""
    b = shipment
    if not isinstance(b, dict):
        raise CarbonError('invalid_shipment', 'A shipment is an object with transport_mode and shipping_type.')
    mode, stype, unit = hierarchy(b)
    c, opts = cargo(b, mode, stype, unit), _options(b)
    raw = b.get('legs')
    if raw is None:
        raw = [{'mode': mode, 'distance_km': b.get('distance_km'), 'from': b.get('from'), 'to': b.get('to')}]
    elif any(b.get(k) not in (None, '') for k in ('distance_km', 'from', 'to')):
        raise CarbonError('conflicting_legs', 'Send legs, or distance_km with from and to, not both.')
    if not isinstance(raw, list) or not raw or not all(isinstance(x, dict) for x in raw):
        raise CarbonError('invalid_legs', 'legs must be a non-empty list of objects.')
    legs = []
    for x in raw:
        lm = str(x.get('mode') or '').strip().upper()
        if lm not in LEG_MODES:
            raise CarbonError('invalid_leg_mode', f"leg mode must be one of {', '.join(LEG_MODES)}.")
        if lm == 'AIR' and mode != 'Air':
            raise CarbonError('invalid_leg_mode', 'An AIR leg needs transport_mode Air.')
        a, z = _point(x.get('from')), _point(x.get('to'))
        km = _num(x, 'distance_km', 0.1, 50000)
        gcd = None
        if lm == 'AIR':
            gcd = km
            if None not in (a.get('lat'), a.get('lng'), z.get('lat'), z.get('lng')):
                gcd = haversine_km((a['lat'], a['lng']), (z['lat'], z['lng']))
            if gcd is None:
                raise CarbonError('distance_required', 'Air needs distance_km (great circle) or coordinates of both airports.')
            if gcd > 20040:
                raise CarbonError('invalid_distance_km', 'A great circle is never longer than about 20,000 km. Split the flight into legs.')
            km = gcd + AIR_GCD_UPLIFT_KM
        elif km is None:
            raise CarbonError('distance_required', 'Send distance_km. This library does not calculate routes.')
        legs.append({'mode': lm, 'distance_km': round(km, 1),
                     'emissions': leg_emissions(lm, km, mode, stype, c, opts, gcd or km, a, z)})
    tot, km = sum_legs(legs), sum(x['distance_km'] for x in legs)
    tkm = c['mass_t'] * km
    return {'method': METHOD, 'factor_set': FACTOR_SET,
            'shipment': {'transport_mode': mode, 'shipping_type': stype, 'transport_unit': unit, 'units': c['units'],
                         'teu': c['teu'], 'cargo_t': c['mass_t'], 'cargo_basis': c['mass_basis'],
                         **({'chargeable_kg': c['chargeable_kg']} if c.get('chargeable_kg') else {})},
            'totals': {'co2e_kg': tot, 'distance_km': round(km, 1),
                       'intensity_g_per_tkm': round(tot['wtw'] * 1000 / tkm, 2) if tkm else None},
            'legs': legs}
