// Compares engine/engine.js with the Python engine it was ported from, on the same inputs.
//
// It needs python3 and the Python package, by default the one in the parent folder of this
// site. Set OPEN_FREIGHT_CO2 to use another clone. Without it, the comparison is skipped.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CarbonError, CONTAINERS, SHIPPING_TYPES, calculate, pyRound } from "../engine/engine.js";

const SITE = fileURLToPath(new URL("../", import.meta.url));
const REPO = process.env.OPEN_FREIGHT_CO2 || path.join(SITE, "..");
const SKIP = existsSync(path.join(REPO, "open_freight_co2", "engine.py")) ? false : "no clone of open-freight-co2 found";
const VALID_PER_TYPE = 1000;
const INVALID = 6000;

const PYTHON = `
import json, sys
sys.path.insert(0, sys.argv[1])
from open_freight_co2 import CarbonError, calculate
def run(s):
    try:
        return {"ok": calculate(s)}
    except CarbonError as e:
        return {"error": [e.code, str(e)]}
json.dump([run(s) for s in json.load(sys.stdin)], sys.stdout)
`;

/** A small seeded generator (mulberry32), so a failure can be repeated. */
function generator(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = generator(20261223);
const pick = (list) => list[Math.floor(random() * list.length)];
const chance = (p) => random() < p;
const between = (lo, hi) => lo + random() * (hi - lo);
/** Whole numbers, halves and long decimals, because rounding ties need all of them. */
const amount = (lo, hi) => {
  const x = between(lo, hi);
  return pick([Math.max(lo, Math.round(x)), Math.max(lo, Math.round(x * 2) / 2), Math.max(lo, Math.round(x * 1000) / 1000), x]);
};

const COUNTRIES = ("CN HK JP KR VN SG IN AE SA IT TR ES FR EG MA RU DE PL NL GB US CA MX BR AR CL AU NZ ZA NG KE KZ GE UA "
  + "IL TN CH AT CZ RS LU GR SE FI PT AQ XK AF UZ").split(" ");

function place() {
  if (chance(0.1)) {
    return undefined;
  }
  const code = chance(0.05) ? pick(COUNTRIES).toLowerCase() : pick(COUNTRIES);
  if (chance(0.5)) {
    return code;
  }
  return { country_code: code, lat: Math.round(between(-60, 70) * 1e4) / 1e4, lng: Math.round(between(-180, 180) * 1e4) / 1e4 };
}

function base(mode, type) {
  const s = { transport_mode: mode, shipping_type: type };
  if (chance(0.3)) {
    s.units = Math.ceil(between(0, 12));
  }
  const units = s.units || 1;
  if (type === "FCL") {
    if (chance(0.9)) {
      s.transport_unit = pick(Object.keys(CONTAINERS).filter((u) => mode !== "Road" || u !== "45'hc").concat("40HC", "20GP"));
    }
    if (chance(0.6)) {
      s.weight_kg = amount(100, 36000 * units);
    }
  } else if (type === "RoRo") {
    s.transport_unit = pick(["Truck", "Trailer", "Lorry", "Van", "Car", "Plant"]);
    if (chance(0.5)) {
      s.weight_mt = amount(1, 60);
    }
  } else if (type === "Bulk") {
    s.weight_mt = amount(100, 250000);
    if (chance(0.5)) {
      s.vessel_dwt = Math.min(500000, Math.ceil(s.weight_mt * between(1, 2)) + 100);
    }
  } else if (chance(0.8)) {
    s.weight_kg = amount(1, 25000);
  } else {
    s.weight_mt = amount(1, 25);
  }
  if (type === "ULD" && chance(0.7)) {
    s.transport_unit = pick(["AKE", "PMC", "PAG"]);
  }
  if (["Aircargo", "ULD", "LCL", "LTL"].includes(type) && chance(0.4)) {
    s.volume_cbm = amount(0.1, 90);
  }
  if (chance(0.4)) {
    s.aircraft = pick(["unknown", "freighter", "belly"]);
  }
  if (chance(0.4)) {
    s.rail_traction = pick(["average", "electric", "diesel"]);
  }
  if (chance(0.08)) {
    s.intensity_override = { [mode.toUpperCase()]: amount(0, 900) };
  }
  return s;
}

function leg(mode) {
  const l = { mode, distance_km: mode === "AIR" ? amount(1, 19000) : amount(1, 30000), from: place(), to: place() };
  return JSON.parse(JSON.stringify(l));
}

function valid(mode, type) {
  const s = base(mode, type);
  if (chance(0.25)) {
    const main = mode.toUpperCase();
    s.legs = [leg("ROAD"), leg(main), leg(pick(["ROAD", "RAIL", "RIVER", main]))];
    return s;
  }
  const { distance_km, from, to } = leg(mode.toUpperCase());
  return JSON.parse(JSON.stringify({ ...s, distance_km, from, to }));
}

const BREAKS = [
  (s) => { delete s.transport_mode; }, (s) => { s.transport_mode = "Pipeline"; }, (s) => { s.shipping_type = "Parcel"; },
  (s) => { s.transport_unit = "53'hc"; }, (s) => { s.weight_kg = -5; }, (s) => { s.weight_kg = "ten"; },
  (s) => { s.weight_kg = 10; s.weight_mt = 1; }, (s) => { delete s.weight_kg; delete s.weight_mt; },
  (s) => { s.weight_kg = 9e8; }, (s) => { s.units = 1.5; }, (s) => { s.units = 0; }, (s) => { s.vessel_dwt = 100; },
  (s) => { s.vessel_dwt = 5; }, (s) => { s.rail_traction = "steam"; }, (s) => { s.aircraft = "airship"; },
  (s) => { s.intensity_override = { TRUCK: 5 }; }, (s) => { s.intensity_override = [1]; },
  (s) => { s.intensity_override = { SEA: "x" }; }, (s) => { s.legs = []; }, (s) => { s.legs = "road"; },
  (s) => { s.legs = [{ mode: "CANAL", distance_km: 5 }]; }, (s) => { s.legs = [{ mode: "AIR", distance_km: 500 }]; },
  (s) => { s.distance_km = 100; s.legs = [{ mode: "ROAD", distance_km: 5 }]; }, (s) => { delete s.distance_km; delete s.legs; },
  (s) => { s.distance_km = 0; delete s.legs; }, (s) => { s.distance_km = 20041; delete s.legs; },
  (s) => { s.distance_km = 60000; delete s.legs; }, (s) => { s.from = "Germany"; delete s.legs; },
  (s) => { s.from = 7; delete s.legs; }, (s) => { s.from = { country_code: "DE", lat: 95 }; delete s.legs; },
  (s) => { s.distance_km = " 1_200.5 "; delete s.legs; }, (s) => { s.weight_kg = "1e3"; delete s.weight_mt; },
];

function broken() {
  const [mode, type] = pick(SHIPPING_TYPES);
  const s = valid(mode, type.split("/")[0]);
  pick(BREAKS)(s);
  if (chance(0.2)) {
    pick(BREAKS)(s);
  }
  return s;
}

function runJs(shipment) {
  try {
    return { ok: calculate(shipment) };
  } catch (error) {
    if (error instanceof CarbonError) {
      return { error: [error.code, error.message] };
    }
    throw error;
  }
}

function runPython(shipments) {
  const done = spawnSync("python3", ["-c", PYTHON, REPO], { input: JSON.stringify(shipments), encoding: "utf8", maxBuffer: 2 ** 30 });
  assert.equal(done.status, 0, done.stderr);
  return JSON.parse(done.stdout);
}

function compare(shipments) {
  const python = runPython(shipments);
  const counts = { ok: 0, error: 0, codes: new Set() };
  let mismatches = 0;
  let first = null;
  shipments.forEach((shipment, i) => {
    const js = JSON.parse(JSON.stringify(runJs(shipment)));
    counts[js.ok ? "ok" : "error"] += 1;
    if (js.error) {
      counts.codes.add(js.error[0]);
    }
    try {
      assert.deepEqual(js, python[i]);
    } catch (error) {
      mismatches += 1;
      first ||= `${JSON.stringify(shipment)}\n${error.message}`;
    }
  });
  assert.equal(mismatches, 0, `${mismatches} mismatches, first:\n${first}`);
  return counts;
}

test("factors.json is byte-identical to the Python package's", { skip: SKIP }, () => {
  assert.ok(readFileSync(path.join(SITE, "engine/factors.json")).equals(readFileSync(path.join(REPO, "open_freight_co2/data/factors.json"))));
});

test("valid shipments of every type give the same result as Python", { skip: SKIP }, (t) => {
  let total = 0;
  for (const [mode, name] of SHIPPING_TYPES) {
    for (const type of name.split("/")) {
      const n = name.includes("/") ? VALID_PER_TYPE / 2 : VALID_PER_TYPE;
      const counts = compare(Array.from({ length: n }, () => valid(mode, type)));
      assert.equal(counts.error, 0, `${mode} ${type}: ${[...counts.codes]}`);
      total += counts.ok;
    }
  }
  t.diagnostic(`${total} valid shipments, 0 mismatches`);
});

test("invalid shipments give the same error code and message as Python", { skip: SKIP }, (t) => {
  const counts = compare(Array.from({ length: INVALID }, broken));
  t.diagnostic(`${counts.error} refused and ${counts.ok} accepted by both, ${counts.codes.size} error codes, 0 mismatches`);
  assert.ok(counts.codes.size >= 18, [...counts.codes].join(" "));
});

test("rounding follows Python on ties", { skip: SKIP }, () => {
  const values = [0.5, 1.5, 2.5, 0.125, 0.375, 2.675, 1.005, -0.125, 1e-7, 123456.785, 0.045];
  for (let i = 0; i < 4000; i += 1) {
    values.push(Math.round(between(0, 1e5)) / 8, between(0, 1e6));
  }
  const code = "import json,sys; print(json.dumps([[round(v,d) for d in (1,2,3,4)] for v in json.load(sys.stdin)]))";
  const done = spawnSync("python3", ["-c", code], { input: JSON.stringify(values), encoding: "utf8", maxBuffer: 2 ** 28 });
  assert.deepEqual(values.map((v) => [1, 2, 3, 4].map((d) => pyRound(v, d) + 0)), JSON.parse(done.stdout).map((r) => r.map((v) => v + 0)));
});

test("the twelve published examples", { skip: SKIP }, () => {
  const examples = JSON.parse(readFileSync(path.join(REPO, "examples/twelve_types.json"), "utf8"));
  assert.equal(examples.length, 12);
  for (const example of examples) {
    assert.equal(calculate(example.shipment).totals.co2e_kg.wtw, example.wtw_kg, example.name);
  }
});

test("the demo figures", () => {
  const kg = (s) => calculate(s).totals.co2e_kg.wtw;
  const lane = { from: "CN", to: "DE" };
  assert.equal(kg({ transport_mode: "Air", shipping_type: "Aircargo", weight_kg: 1000, distance_km: 9000, ...lane }), 7166.86);
  assert.equal(kg({ transport_mode: "Sea", shipping_type: "LCL", weight_kg: 1000, distance_km: 20000, ...lane }), 94);
  const road = { transport_mode: "Road", weight_mt: 10, distance_km: 500, from: "DE", to: "PL" };
  assert.equal(kg({ ...road, shipping_type: "FTL" }), 505);
  const ltl = calculate({ ...road, shipping_type: "LTL" });
  assert.equal(ltl.totals.co2e_kg.wtw, 625);
  assert.equal(ltl.legs[0].emissions.intensity.assumption, true);
});
