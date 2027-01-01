# Open Freight CO2

**The first open-source carbon emissions calculator for international logistics that covers 12 shipping types** across sea, air, road and rail. (To our knowledge, as of December 2026. Know an earlier one? Open an issue and we will correct this line.)

Open formulas, open factors, one classification for every shipment. It follows ISO 14083:2023 and the GLEC Framework v3.2.

- Python standard library only
- No network access, no API key, no telemetry
- Every emission factor cites the GLEC table or section it comes from
- Every assumed emission factor is marked in the result

## The 12 shipping types

| Mode | Types |
|---|---|
| **Sea** | FCL, LCL, Bulk, RoRo |
| **Air** | Aircargo, ULD |
| **Road** | FTL, LTL, FCL |
| **Rail** | FCL, FWL / FTL (full wagon or block train), LWL |

Most calculators ask for a mode and a weight. The shipping type changes the answer: a full container is counted per TEU, a part load per tonne, and a container on a truck or train includes its own weight.

## Quick start

```sh
git clone https://github.com/Navo24S/open-freight-co2
cd open-freight-co2
echo '{"transport_mode": "Road", "shipping_type": "FTL", "weight_kg": 10000, "distance_km": 500, "from": "DE", "to": "PL"}' | python -m open_freight_co2 -
```

```python
from open_freight_co2 import calculate

r = calculate({
    'transport_mode': 'Sea', 'shipping_type': 'FCL', 'transport_unit': "40'hc",
    'legs': [
        {'mode': 'ROAD', 'distance_km': 100, 'from': 'CN', 'to': 'CN'},
        {'mode': 'SEA', 'distance_km': 20000, 'from': 'CN', 'to': 'NL'},
        {'mode': 'RAIL', 'distance_km': 700, 'from': 'NL', 'to': 'DE'},
    ],
})
print(r['totals'])
```

## Worked examples

Each line can be checked by hand and is a test in this repository.

| Shipment | Calculation | CO2e, kg WTW |
|---|---|---|
| Sea FCL, one 40'hc, Asia to North Europe | 2 TEU x 10,000 km x 47.0 g | 940.00 |
| Sea LCL, 2 t, Asia to North Europe | 2 t x 10,000 km x 4.7 g | 94.00 |
| Sea Bulk, 60,000 t | 60,000 t x 10,000 km x 5.9 g | 3,540,000.00 |
| Sea RoRo, one truck (30 t gross) | 30 t x 500 km x 42.5 g | 637.50 |
| Air Aircargo, 1 t, long haul | 1 t x (9,000 + 95) km x 788 g | 7,166.86 |
| Air ULD, one PMC with 3 t, freighter | 3 t x (9,000 + 95) km x 608 g | 16,589.28 |
| Road FTL, 10 t, Europe | 10 t x 500 km x 101 g | 505.00 |
| Road LTL, 1 t, Europe | 1 t x 500 km x 125 g | 62.50 |
| Road FCL, one 40'hc, Europe | (20 + 3.9) t x 100 km x 101 g | 241.39 |
| Rail FCL, one 40'hc, Europe | (20 + 3.9) t x 1,000 km x 17.1 g | 408.69 |
| Rail FTL (block train), 100 t, Europe | 100 t x 1,000 km x 18.4 g x 0.9 | 1,656.00 |
| Rail LWL, 5 t, Europe | 5 t x 1,000 km x 18.4 g x 1.25 | 115.00 |

## Input

| Field | Meaning |
|---|---|
| `transport_mode`, `shipping_type` | One of the 12 types above |
| `transport_unit` | Container for FCL (`20'st`, `40'st`, `40'hc`, `20'rf`, `40'rf`, and `45'hc` on Sea and Rail), vehicle for RoRo (Truck, Trailer, Lorry, Van, Car, Plant), ULD (AKE, PMC, PAG) |
| `units` | Number of containers or vehicles. For ULD it is informative only |
| `weight_kg` or `weight_mt` | Total cargo mass of the shipment, not per unit. Send one of the two. Optional for FCL and RoRo |
| `distance_km`, `from`, `to` | One leg. `from` and `to` are country codes or `{"country_code", "lat", "lng"}`. Send coordinates for US and Canadian ports, otherwise the East Coast is assumed |
| `legs` | A chain of legs, each with `mode`, `distance_km`, `from`, `to`. Use it instead of the fields above |
| `vessel_dwt`, `aircraft`, `rail_traction` | Optional detail for bulk, air and rail |
| `intensity_override` | Your carrier's own intensity per leg mode, for example `{"SEA": 61.5}`. The unit is g CO2e per TEU km for Sea FCL on sea and river legs, and g CO2e per t km everywhere else |

## Website with an AI assistant

[open-freight-co2.vercel.app](https://open-freight-co2.vercel.app) runs the same formulas in the browser. Describe a shipment in plain words or fill in the form. The AI model only reads your request, the number comes from the open code. The assistant needs your own model key, the form does not. Source and tests: [site/](site/README.md).

## What is not here

You bring the distance. Route calculation, place search, maps and the hosted API are separate Navo services and are not part of this repository. For automatic sea, road and rail routing, use the hosted calculator at [carbon.navo24.com](https://carbon.navo24.com).

## Method

Formulas, rules, assumptions and limits: [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## Tests

```sh
python -m unittest discover -s tests -t .
```

## Contributing

Corrections and pull requests are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

Code: [Apache License 2.0](LICENSE). Default intensities come from the GLEC Framework by Smart Freight Centre, see [NOTICE](NOTICE). The licence does not cover the Navo name or logo.

## Checks that check the checks

Every pull request runs `node .github/checks/checks.mjs change`: no new untyped code, no temporary code without an `expires:` date, no dead path in a document. Run it before you push. How to pass, and how to add a planted bug: `.github/checks/README.md`.
