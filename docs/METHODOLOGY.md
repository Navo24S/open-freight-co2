# Methodology

Activity-based calculation following ISO 14083:2023 and the GLEC Framework v3.2 (Smart Freight Centre, October 2025).

```
CO2e = activity x intensity
```

- **Activity** is cargo mass (t) x distance (km). Sea FCL uses TEU x distance.
- **Intensity** is grams of CO2e per t km or TEU km, well-to-wheel (WTW). WTW = tank-to-wheel (TTW) + well-to-tank (WTT). Every result returns all three.
- A transport chain is the sum of its legs.

Every factor is in [`factors.json`](../open_freight_co2/data/factors.json) with the GLEC table it comes from.

## The 12 shipping types

| # | Mode | Type | Activity | Intensity |
|---|---|---|---|---|
| 1 | Sea | FCL | TEU km | Container ship by trade lane, dry or reefer (32 lanes, Tables 18 and 19) |
| 2 | Sea | LCL | t km | The same lane value at 10 t per TEU |
| 3 | Sea | Bulk | t km | Bulk carrier class by `vessel_dwt`, or by cargo size (Table 14) |
| 4 | Sea | RoRo | t km, gross | Ro-Ro vessel; vehicle carrier for cars (Table 17) |
| 5 | Air | Aircargo | t km | Short haul under 1,500 km, long haul above (Table 1) |
| 6 | Air | ULD | t km | As Aircargo, on the cargo mass in the ULD |
| 7 | Road | FTL | t km | Articulated truck by region (Tables 6, 8, 12, 13) |
| 8 | Road | LTL | t km | Part-load truck by region |
| 9 | Road | FCL | t km, cargo + tare | Container truck by region |
| 10 | Rail | FCL | t km, cargo + tare | Container train by traction (Tables 4 and 5) |
| 11 | Rail | FWL / FTL | t km | Full wagon, or block train at x0.9 |
| 12 | Rail | LWL | t km | Part wagon at x1.25 |

A chain can also contain inland waterway legs (`RIVER`, Table 2).

## Rules

- **Air distance:** great circle + 95 km per flight. Send airport coordinates or the great-circle `distance_km`; the 95 km is added for you. If you send both, the coordinates are used.
- **Temperature control:** x1.12 on road and rail. The North American road and the sea reefer values already include it.
- **Asia and Africa, road:** x1.22 on the European value. China and India have their own values.
- **US and Canadian ports:** the coast is chosen by longitude. Without coordinates the East Coast is assumed and the result is marked.
- **Unknown trade lane:** the GLEC industry average is used, with a note in the result.
- **Default loads:** 10 t per TEU when an FCL weight is not given. RoRo units have default gross weights.
- **Actual mass only:** chargeable weight is a billing rule. It is returned for air when you send a volume, and never used for CO2e.
- **Primary data:** a carrier's own intensity always beats a default. Send it as `intensity_override`.

## Our assumptions

GLEC sometimes gives several classes and no single default. The class we pick is our choice, and those results carry `"assumption": true`:

- LTL truck size, Ro-Ro vessel size and inland vessel size
- bulk carrier class when `vessel_dwt` is not sent
- container train with unknown traction: 62% electric, 38% diesel
- block train x0.9 and part wagon x1.25
- European values for rail or road where we matched no GLEC default, including Turkey and Georgia, or where no country is given
- electric or diesel rail outside Europe: European values
- the East Coast for US and Canadian ports without coordinates

Two inputs are also ours and are not emission factors: typical container tare weights, and default gross weights for RoRo units. A default cargo weight is always named in `cargo_basis`.

If you have a better source for one of these, please open an issue.

## Limits

- Results are estimates from default values, not verified carrier figures.
- Terminals, warehouses and other hubs are not included.
- This library does not calculate routes. The distance you send decides the quality of the result.
