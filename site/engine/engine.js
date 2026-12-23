// Freight CO2e per ISO 14083 and the GLEC Framework: activity based, well-to-wheel.
//
// emissions = activity x intensity
//   activity  = cargo mass (t) x distance (km)  -> t km
//             = TEU x distance (km)             -> TEU km (sea FCL)
//   intensity = g CO2e per t km or TEU km, WTW = TTW + WTT
//
// A port of open_freight_co2/engine.py from https://github.com/Navo24S/open-freight-co2
// (Apache-2.0). Same inputs, results, error codes, notes and rounding, and the same
// factors.json. tests/parity.test.mjs compares the two. No dependencies, no network access
// except reading factors.json next to this file. Works in a browser and in Node.

const FACTORS_URL = new URL("./factors.json", import.meta.url);

async function loadFactors() {
  if (FACTORS_URL.protocol === "file:") {
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(FACTORS_URL, "utf8"));
  }
  const response = await fetch(FACTORS_URL);
  if (!response.ok) {
    throw new Error(`Could not load factors.json (HTTP ${response.status}).`);
  }
  return response.json();
}

export const DATA = await loadFactors();
export const FACTOR_SET = DATA.factor_set;
export const METHOD = DATA.method;
const F = DATA.factors;
const LANES = DATA.container_trade_lanes;
const GLEC = "GLEC Framework v3.2, Module 2 §3";

// ---- Python number and text rules the results depend on ----

/** Python's round(x, digits): nearest decimal of the exact binary value, ties to even. */
export function pyRound(x, digits) {
  if (!Number.isFinite(x) || Math.abs(x) >= 1e21) {
    return x;
  }
  const exact = Math.abs(x).toFixed(Math.min(100, digits + 40));
  const cut = exact.length - (Math.min(100, digits + 40) - digits);
  let text = Math.abs(x).toFixed(digits);
  if (/^50*$/.test(exact.slice(cut))) {
    // An exact tie. toFixed goes up; Python goes to the even digit.
    const down = exact.slice(0, cut).replace(/\.$/, "");
    text = Number(down.at(-1)) % 2 === 0 ? down : text;
  }
  return x < 0 ? -Number(text) : Number(text);
}

/** Python's format(x, "g"). */
function pyG(x) {
  if (x === 0) {
    return "0";
  }
  const [digits, exponent] = x.toExponential(5).split("e");
  const e = Number(exponent);
  if (e < -4 || e >= 6) {
    const mantissa = digits.includes(".") ? digits.replace(/\.?0+$/, "") : digits;
    return `${mantissa}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
  }
  const fixed = x.toFixed(Math.max(0, 5 - e));
  return fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
}

/** Python's sum() of floats from version 3.12: compensated summation. */
function pySum(values) {
  let total = 0;
  let carry = 0;
  for (const x of values) {
    const t = total + x;
    carry += Math.abs(total) >= Math.abs(x) ? (total - t) + x : (x - t) + total;
    total = t;
  }
  return total + carry;
}

const isMissing = (v) => v === undefined || v === null || v === "";
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isTruthy = (v) => (typeof v === "object" && v !== null ? Object.keys(v).length > 0 : Boolean(v));
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const text = (v) => (typeof v === "object" && v !== null ? JSON.stringify(v) : String(v));
const textOr = (v) => (isTruthy(v) ? text(v) : "");
const up = (v) => (isMissing(v) ? null : text(v).trim().toUpperCase());
const words = (s) => new Set(s.split(" "));
const title = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

const FLOAT = /^[+-]?(\d+(_\d+)*\.?(\d+(_\d+)*)?|\.\d+(_\d+)*)(e[+-]?\d+(_\d+)*)?$/i;

/** Python's float() for a number or text. Returns undefined when it would raise. */
function pyFloat(v) {
  if (typeof v === "number") {
    return v;
  }
  if (typeof v !== "string") {
    return undefined;
  }
  const s = v.trim();
  if (FLOAT.test(s)) {
    return Number(s.replaceAll("_", ""));
  }
  if (/^[+-]?nan$/i.test(s)) {
    return NaN;
  }
  if (/^[+-]?inf(inity)?$/i.test(s)) {
    return s.startsWith("-") ? -Infinity : Infinity;
  }
  return undefined;
}

// ---- Country groups used to pick a trade lane or a regional factor ----

const NEA = words("CN HK MO TW KR KP JP MN");
const SEA = words("VN TH SG MY ID PH KH MM BN LA TL");
const MEI = words("AE SA QA KW BH OM IQ IR YE JO IN PK BD LK MV");
const MED = words("IT GR TR MT CY IL LB SY LY TN DZ SI HR ME AL BA MC BG RO UA GE PS");
const NEU = words("GB IE NL BE DE PT PL DK NO SE FI EE LV LT IS FO GL");
const LAT = words("MX GT BZ HN SV NI CR PA CO VE GY SR GF EC PE BO BR PY UY AR CL CU JM HT DO PR BS BB TT AG DM GD KN LC VC "
  + "AW CW SX KY TC VG VI GP MQ BQ");
const OCE = words("AU NZ PG FJ NC PF SB VU WS TO KI MH FM PW GU NR TV CK NU");
const AFR = words("EG MA MR SN GM GW GN SL LR CI GH TG BJ NG CM GQ GA CG CD AO NA ZA MZ MG MU RE TZ KE SO DJ ER SD SS "
  + "CV ST KM SC YT SH ET UG RW BI MW ZM ZW BW LS SZ NE ML BF TD CF");
const REGIONS = [["NEA", NEA], ["SEA", SEA], ["MEI", MEI], ["MED", MED], ["NEU", NEU], ["LAT", LAT], ["OCE", OCE], ["AFR", AFR]];

// On two seas or two continents: Asia and Africa for road, not covered by the European rail defaults.
const MED_ASIA_AFR = words("DZ TN LY IL LB SY PS");
const ASIA_ROAD_EXTRA = words("AF KZ KG TJ TM UZ AZ AM");
// European road and rail defaults apply here without an assumption.
const EUROPE = new Set([...NEU, ...MED, ...words("FR ES AT CH CZ SK HU RS MK LU LI BY MD RU XK AD SM VA")]
  .filter((cc) => !MED_ASIA_AFR.has(cc) && cc !== "TR" && cc !== "GE"));

const known = (v) => v !== undefined && v !== null;

/** Port country (+ coordinates for countries on two seas) -> CCWG region code. */
export function seaRegion(country, lat = null, lng = null) {
  const cc = (country || "").toUpperCase();
  if (!cc) {
    return null;
  }
  if (cc === "FR") {
    return known(lat) && lat < 44.5 ? "MED" : "NEU";
  }
  if (cc === "ES") {
    return known(lat) && lat > 42.8 ? "NEU" : "MED";
  }
  if (cc === "EG") {
    return !known(lat) || lat > 30.5 ? "MED" : "AFR";
  }
  if (cc === "MA") {
    return known(lng) && lng > -6.0 ? "MED" : "AFR";
  }
  if (cc === "RU") {
    if (known(lng) && lng > 100) {
      return "NEA";
    }
    return known(lat) && lat < 48 ? "MED" : "NEU";
  }
  if (cc === "US" || cc === "CA") {
    return known(lng) && lng < -100 ? "NAW" : "NAE";
  }
  const found = REGIONS.find(([, group]) => group.has(cc));
  return found ? found[0] : null;
}

/** Two CCWG regions -> trade lane key (null when a region is unknown: industry average then). */
export function tradeLane(ra, rb) {
  if (!ra || !rb) {
    return null;
  }
  const pair = [ra, rb];
  const both = (...group) => pair.every((r) => group.includes(r));
  const only = (r) => ra === r && rb === r;
  const any = (...group) => pair.some((r) => group.includes(r));
  const other = (...group) => pair.find((r) => !group.includes(r));
  if (both("NEA", "SEA")) {
    return only("NEA") ? "intra_nea" : only("SEA") ? "intra_sea" : "sea_nea";
  }
  if (any("NEA", "SEA")) {
    return { MED: "asia_med", NEU: "asia_neu", MEI: "asia_mei", AFR: "asia_africa", NAE: "asia_nae",
      NAW: "asia_naw", LAT: "asia_lat", OCE: "asia_oce" }[other("NEA", "SEA")];
  }
  if (both("MED", "NEU")) {
    return only("NEU") ? "intra_neu" : only("MED") ? "intra_med" : "neu_med";
  }
  if (any("MED", "NEU")) {
    const e = pair.find((r) => r === "MED" || r === "NEU");
    const x = other("MED", "NEU");
    if (x === "NAE" || x === "NAW") {
      return `${e.toLowerCase()}_${x.toLowerCase()}`;
    }
    return { AFR: "eu_africa", LAT: "eu_lat", MEI: "eu_mei", OCE: "eu_oce" }[x];
  }
  if (both("NAE", "NAW")) {
    return "intra_na";
  }
  if (any("NAE", "NAW")) {
    return { LAT: "na_lat", MEI: "na_mei", AFR: "na_africa", OCE: "na_oce" }[other("NAE", "NAW")];
  }
  if (only("MEI")) {
    return "intra_mei";
  }
  if (only("AFR")) {
    return "intra_africa";
  }
  if (only("LAT")) {
    return "intra_lat";
  }
  return any("LAT") && any("AFR") ? "lat_africa" : "other";
}

// Assumption: cargo t -> smallest common class that lifts it.
const BULK_CLASSES = [[30000, "sea_bulk_10_35k"], [55000, "sea_bulk_35_60k"], [90000, "sea_bulk_60_100k"], [180000, "sea_bulk_100_200k"]];
// vessel_dwt sent by the client -> GLEC Table 14 class.
const BULK_DWT = [[10000, "sea_bulk_0_10k"], [35000, "sea_bulk_10_35k"], [60000, "sea_bulk_35_60k"], [100000, "sea_bulk_60_100k"],
  [200000, "sea_bulk_100_200k"]];

function bulkKey(massT, dwt) {
  if (dwt) {
    return [(BULK_DWT.find(([limit]) => dwt < limit) || [0, "sea_bulk_200k"])[1], false];
  }
  return [(BULK_CLASSES.find(([limit]) => massT <= limit) || [0, "sea_bulk_200k"])[1], true];
}

function roadRegion(country) {
  const cc = (country || "").toUpperCase();
  if (cc === "US" || cc === "CA" || cc === "MX") {
    return "NA";
  }
  if (cc === "CN" || cc === "IN") {
    return cc;
  }
  if ([NEA, SEA, MEI, AFR, MED_ASIA_AFR, ASIA_ROAD_EXTRA].some((group) => group.has(cc))) {
    return "ASIA_AFR";
  }
  if (OCE.has(cc)) {
    return "OCE";
  }
  return EUROPE.has(cc) || LAT.has(cc) ? "EU_SA" : "OTHER";
}

// ---- Rules and assumptions ----

export const RULES = {
  ROAD_ASIA_AFRICA_UPLIFT: 1.22, // GLEC v3.2 §3 road: Asia (except China, India) and Africa, vehicles > 3.5 t
  REEFER_UPLIFT: 1.12, // GLEC v3.2 §3: temperature controlled road (> 3.5 t) and rail freight, +12%
  LWL_UPLIFT: 1.25, // assumption: part wagon load, lower wagon utilisation
  RAIL_FTL_FACTOR: 0.9, // assumption: block train runs fuller than a single wagon mix
  AIR_GCD_UPLIFT_KM: 95, // GLEC: great circle + 95 km per flight
  AIR_SHORT_HAUL_KM: 1500, // GLEC v3.2 Table 1: short haul under 1,500 km
  MAX_CONTAINER_T: 36, // sanity limit, the maximum gross mass of an ISO container
};

// Canonical unit -> [TEU, tare t, default cargo t, reefer].
export const CONTAINERS = {
  "20'st": [1.0, 2.3, 10.0, false], "40'st": [2.0, 3.75, 20.0, false], "40'hc": [2.0, 3.9, 20.0, false],
  "45'hc": [2.25, 4.8, 22.5, false], "20'rf": [1.0, 3.0, 10.0, true], "40'rf": [2.0, 4.8, 20.0, true],
};
const CONTAINER_CODES = { "20ST": "20'st", "40ST": "40'st", "40HC": "40'hc", "45HC": "45'hc", "20RF": "20'rf", "40RF": "40'rf",
  "20GP": "20'st", "40GP": "40'st", "40HQ": "40'hc", "20DV": "20'st", "40DV": "40'st" };
export const RORO_UNITS = { TRUCK: 30.0, TRAILER: 25.0, LORRY: 18.0, VAN: 3.0, CAR: 1.5, PLANT: 20.0 }; // gross t per unit
export const ULD_UNITS = ["AKE", "PMC", "PAG"];
export const TYPES = {
  Sea: { FCL: "FCL", LCL: "LCL", BULK: "Bulk", RORO: "RoRo" },
  Air: { AIRCARGO: "Aircargo", ULD: "ULD" },
  Road: { FTL: "FTL", LTL: "LTL", FCL: "FCL" },
  Rail: { FCL: "FCL", FWL: "FWL", FTL: "FTL", LWL: "LWL" },
};
const MODES = { SEA: "Sea", OCEAN: "Sea", AIR: "Air", ROAD: "Road", RAIL: "Rail" };
const TYPE_ALIASES = { "RO-RO": "RORO", "AIR-CARGO": "AIRCARGO", "AIR CARGO": "AIRCARGO", GENERAL: "AIRCARGO" };
const DEFAULT_TYPE = { Sea: "FCL", Air: "Aircargo", Road: "FTL", Rail: "FCL" };
const LEG_MODES = ["SEA", "AIR", "ROAD", "RAIL", "RIVER"];

/** Invalid input. `code` is stable, `message` is for people. */
export class CarbonError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CarbonError";
    this.code = code;
  }
}

function containerUnit(v) {
  const s = (up(v) || "").replaceAll("'", "").replaceAll("’", "").replaceAll(" ", "");
  if (!s) {
    return null;
  }
  return own(CONTAINER_CODES, s) || Object.keys(CONTAINERS).find((k) => k.replaceAll("'", "").toUpperCase() === s) || null;
}

/** Shipment -> [mode, shipping type, unit]. */
function hierarchy(b) {
  const rawMode = up(own(b, "transport_mode"));
  let rawType = up(own(b, "shipping_type"));
  if (rawType) {
    rawType = own(TYPE_ALIASES, rawType) || rawType;
  }
  if (!rawMode) {
    throw new CarbonError("invalid_transport_mode", "Send transport_mode (Sea, Air, Road, Rail) and shipping_type.");
  }
  const mode = own(MODES, rawMode);
  if (!mode) {
    throw new CarbonError("invalid_transport_mode", "transport_mode must be one of Sea, Air, Road, Rail.");
  }
  if (rawType && !Object.hasOwn(TYPES[mode], rawType)) {
    throw new CarbonError("invalid_shipping_type", `shipping_type for ${mode} must be one of ${Object.values(TYPES[mode]).join(", ")}.`);
  }
  const stype = rawType ? TYPES[mode][rawType] : DEFAULT_TYPE[mode];
  const rawUnit = own(b, "transport_unit");
  let unit = null;
  if (stype === "FCL") {
    unit = containerUnit(isTruthy(rawUnit) ? rawUnit : "40HC");
    if (mode === "Road" && unit === "45'hc") {
      throw new CarbonError("invalid_transport_unit", "Road FCL accepts 20'st, 40'st, 40'hc, 20'rf, 40'rf.");
    }
    if (!unit) {
      throw new CarbonError("invalid_transport_unit", "Container must be one of 20'st, 40'st, 40'hc, 45'hc, 20'rf, 40'rf (20ST, 40HC... also accepted).");
    }
  } else if (stype === "RoRo") {
    unit = up(rawUnit) || "TRUCK";
    if (!Object.hasOwn(RORO_UNITS, unit)) {
      throw new CarbonError("invalid_transport_unit", `RoRo unit must be one of ${Object.keys(RORO_UNITS).map(title).join(", ")}.`);
    }
    unit = title(unit);
  } else if (stype === "ULD") {
    unit = up(rawUnit) || "PMC";
    if (!ULD_UNITS.includes(unit)) {
      throw new CarbonError("invalid_transport_unit", "ULD must be one of AKE, PMC, PAG.");
    }
  }
  return [mode, stype, unit];
}

function num(b, k, lo, hi) {
  const v = own(b, k);
  if (isMissing(v)) {
    return null;
  }
  const x = pyFloat(v);
  if (x === undefined) {
    throw new CarbonError(`invalid_${k}`, `${k} must be a number.`);
  }
  if (!(lo <= x && x <= hi)) {
    throw new CarbonError(`invalid_${k}`, `${k} must be between ${pyG(lo)} and ${pyG(hi)}.`);
  }
  return x;
}

/** Cargo mass and units for the activity. */
function cargo(b, mode, stype, unit) {
  const count = num(b, "units", 1, 10000) || 1;
  if (!Number.isInteger(count)) {
    throw new CarbonError("invalid_units", "units must be a whole number.");
  }
  const kg = num(b, "weight_kg", 0.1, 1e9);
  const tonnes = num(b, "weight_mt", 0.0001, 1e7);
  if (kg !== null && tonnes !== null) {
    throw new CarbonError("conflicting_weight", "Send weight_kg or weight_mt, not both.");
  }
  let mass = tonnes !== null ? tonnes : kg !== null ? kg / 1000 : null;
  let basis = "declared";
  const out = { units: count, teu: null, tare_t: 0, reefer: false, unit };
  if (stype === "FCL") {
    const [teu, tare, standard, reefer] = CONTAINERS[unit];
    Object.assign(out, { teu: teu * count, tare_t: tare * count, reefer });
    if (mass === null) {
      mass = standard * count;
      basis = `default ${pyG(standard)} t cargo per container (GLEC)`;
    } else if (mass > RULES.MAX_CONTAINER_T * count) {
      throw new CarbonError("invalid_weight", `Cargo is over ${pyG(RULES.MAX_CONTAINER_T)} t per container. Check the weight or the number of units.`);
    }
  } else if (stype === "RoRo") {
    if (mass === null) {
      const standard = RORO_UNITS[unit.toUpperCase()];
      mass = standard * count;
      basis = `default ${pyG(standard)} t per ${unit.toLowerCase()} (gross)`;
    }
  } else {
    if (mass === null) {
      throw new CarbonError("weight_required", `${mode}-${stype} needs weight_kg (or weight_mt for Bulk).`);
    }
    const volume = num(b, "volume_cbm", 0.001, 1e6);
    if (mode === "Air" && volume) {
      // CO2e uses actual mass. Chargeable weight is a billing rule, returned for reference only.
      out.chargeable_kg = pyRound(Math.max(mass * 1000, volume * 1e6 / 6000), 1);
    }
  }
  out.mass_t = pyRound(mass, 4);
  out.mass_basis = basis;
  return out;
}

export function haversineKm(a, b) {
  const [la1, lo1, la2, lo2] = [a[0], a[1], b[0], b[1]].map((v) => v * (Math.PI / 180));
  const s1 = Math.sin((la2 - la1) / 2);
  const s2 = Math.sin((lo2 - lo1) / 2);
  const h = s1 * s1 + Math.cos(la1) * Math.cos(la2) * (s2 * s2);
  return 6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Sea container intensity for a port pair: trade lane if both ends map to a region, else industry average. */
function laneFactor(from, to, reefer, perTonne) {
  const lane = tradeLane(seaRegion(from.country_code, from.lat, from.lng), seaRegion(to.country_code, to.lat, to.lng));
  const kind = reefer ? "reefer" : "dry";
  let key;
  let f;
  if (!lane) {
    key = reefer ? "sea_container_reefer_teu" : "sea_container_teu";
    f = { ...F[key] };
  } else {
    const { label, glec_table: table, [kind]: values } = LANES[lane];
    key = `sea_lane_${lane}_${kind}`;
    f = { g: values.wtw, unit: "TEU km", ttw: pyRound(values.ttw / values.wtw, 3), label: `Container ship, ${label} (${kind})`,
      src: `${GLEC}, Table ${table}, trade lane ${label}, ${title(kind)}` };
  }
  if (perTonne) {
    key += "_tkm";
    f = { ...f, g: pyRound(f.g / 10, 3), unit: "t km", label: `${f.label}, per tonne (10 t per TEU)`, src: `${f.src} / 10 t per TEU` };
  }
  return [key, f, lane];
}

/** Returns [factor id, factor, notes, multiplier]. The region comes from the ends of the leg. */
function pickFactor(leg, mode, stype, c, opts, gcdKm, from, to) {
  const notes = [];
  let mult = 1;
  const reefer = c.reefer;
  const cc = from.country_code || to.country_code;
  const coolChain = () => {
    if (reefer) {
      mult *= RULES.REEFER_UPLIFT;
      notes.push(`temperature controlled x${pyG(RULES.REEFER_UPLIFT)} (GLEC)`);
    }
  };
  if (leg === "SEA") {
    if (stype === "FCL" || stype === "LCL" || mode !== "Sea") {
      const [key, f, lane] = laneFactor(from, to, reefer, stype !== "FCL");
      notes.push(lane ? `trade lane ${LANES[lane].label}` : "trade lane unknown: industry average used");
      if (lane && [from, to].some((p) => (p.country_code === "US" || p.country_code === "CA") && !known(p.lng))) {
        notes.push("US or Canada port without coordinates: East Coast assumed");
      }
      return [key, f, notes, mult];
    }
    if (stype === "Bulk") {
      if (opts.vessel_dwt && c.mass_t > opts.vessel_dwt) {
        throw new CarbonError("invalid_vessel_dwt", "The cargo is heavier than vessel_dwt.");
      }
      const [key, assumption] = bulkKey(c.mass_t, opts.vessel_dwt);
      return [key, { ...F[key], assumption }, notes, mult];
    }
    const key = (c.unit || "").toUpperCase() === "CAR" ? "sea_vehicle_carrier" : "sea_roro";
    return [key, F[key], notes, mult];
  }
  if (leg === "RIVER") {
    const key = stype === "FCL" ? "river_container" : "river";
    return [key, F[key], notes, mult];
  }
  if (leg === "AIR") {
    const haul = (gcdKm || 0) < RULES.AIR_SHORT_HAUL_KM ? "short" : "long";
    const key = `air_${haul}${opts.aircraft ? `_${opts.aircraft}` : ""}`;
    return [key, F[key], notes, mult];
  }
  if (leg === "ROAD") {
    const region = roadRegion(cc);
    const part = stype === "LTL" || (mode !== "Road" && ["LCL", "Aircargo", "ULD", "LWL"].includes(stype));
    if (region === "NA") {
      const key = reefer ? "road_na_reefer" : stype === "FCL" ? "road_na_fcl" : part ? "road_na_ltl" : "road_na_ftl";
      return [key, F[key], notes, mult];
    }
    let key;
    if (region === "CN" || region === "IN") {
      key = `road_${region.toLowerCase()}_${part ? "ltl" : "ftl"}`;
    } else {
      key = stype === "FCL" ? "road_fcl" : part ? "road_ltl" : "road_ftl";
      if (region === "ASIA_AFR") {
        mult *= RULES.ROAD_ASIA_AFRICA_UPLIFT;
        notes.push(`Asia / Africa road x${pyG(RULES.ROAD_ASIA_AFRICA_UPLIFT)} (GLEC)`);
      } else if (region === "OCE") {
        notes.push("no GLEC road default for Oceania: Europe values used");
      } else if (region === "OTHER") {
        notes.push(cc ? "no GLEC road default matched to this country: Europe values used" : "no GLEC road region without a country: Europe values used");
      }
    }
    coolChain();
    return [key, F[key], notes, mult];
  }
  // RAIL
  const traction = opts.rail_traction;
  let key;
  if (["US", "CA", "MX"].includes(cc) && traction !== "electric") {
    key = "rail_na";
  } else if (cc === "IN" && !traction) {
    key = "rail_in";
  } else {
    key = `${stype === "FCL" ? "rail_container" : "rail"}_${traction || "average"}`;
    if (!EUROPE.has(cc)) {
      notes.push(cc ? "no GLEC rail default for this case: Europe values used" : "no GLEC rail region without a country: Europe values used");
    }
  }
  coolChain();
  return [key, F[key], notes, mult];
}

const ASSUMPTION_NOTES = ["part wagon", "block train", "no GLEC", "US or Canada port"];

function legEmissions(leg, km, mode, stype, c, opts, gcdKm, from, to) {
  const [key, f, found, mult] = pickFactor(leg, mode, stype, c, opts, gcdKm, from, to);
  let notes = found;
  let g = f.g * mult;
  if (leg === "RAIL" && mode === "Rail" && stype === "LWL") {
    g *= RULES.LWL_UPLIFT;
    notes.push(`part wagon x${pyG(RULES.LWL_UPLIFT)}`);
  }
  if (leg === "RAIL" && mode === "Rail" && stype === "FTL") {
    g *= RULES.RAIL_FTL_FACTOR;
    notes.push(`block train x${pyG(RULES.RAIL_FTL_FACTOR)}`);
  }
  const unit = f.unit === "TEU km" ? "TEU km" : "t km";
  const tare = (leg === "ROAD" || leg === "RAIL") && stype === "FCL" ? c.tare_t : 0;
  const activity = unit === "TEU km" ? c.teu * km : (c.mass_t + tare) * km;
  const override = own(opts.intensity_override, leg) ?? null;
  if (override !== null) {
    g = override;
    notes = ["intensity override (primary data)"];
  }
  const wtw = activity * g / 1000;
  const ttw = wtw * f.ttw;
  const assumed = Boolean(f.assumption) || notes.some((n) => ASSUMPTION_NOTES.some((start) => n.startsWith(start)));
  return {
    activity: pyRound(activity, 1),
    activity_unit: unit,
    intensity: { value: pyRound(g, 3), unit: `g CO2e / ${unit}`, class: f.label, source: override === null ? f.src : "client primary data",
      factor_id: key, assumption: override === null ? assumed : false },
    co2e_kg: { wtw: pyRound(wtw, 2), ttw: pyRound(ttw, 2), wtt: pyRound(wtw - ttw, 2) },
    notes,
  };
}

/** The 12 shipping types. Rail FWL and FTL are one type with two load patterns. */
export const SHIPPING_TYPES = [
  ["Sea", "FCL", "Full container load"], ["Sea", "LCL", "Less than container load"],
  ["Sea", "Bulk", "Dry bulk"], ["Sea", "RoRo", "Roll-on/roll-off"],
  ["Air", "Aircargo", "General air cargo"], ["Air", "ULD", "Unit load device"],
  ["Road", "FTL", "Full truck load"], ["Road", "LTL", "Part load / groupage"],
  ["Road", "FCL", "Container trucking"], ["Rail", "FCL", "Container by rail"],
  ["Rail", "FWL/FTL", "Full wagon (FWL) or block train (FTL)"], ["Rail", "LWL", "Less than wagon load"],
];

function options(b) {
  const traction = textOr(own(b, "rail_traction")).trim().toLowerCase() || null;
  if (![null, "average", "electric", "diesel"].includes(traction)) {
    throw new CarbonError("invalid_rail_traction", "rail_traction must be average, electric or diesel.");
  }
  const aircraft = textOr(own(b, "aircraft")).trim().toLowerCase() || null;
  if (![null, "unknown", "freighter", "belly"].includes(aircraft)) {
    throw new CarbonError("invalid_aircraft", "aircraft must be unknown, freighter or belly.");
  }
  const raw = own(b, "intensity_override");
  const override = isTruthy(raw) ? raw : {};
  if (!isObject(override) || Object.keys(override).some((k) => !LEG_MODES.includes(k))) {
    throw new CarbonError("invalid_intensity_override", 'intensity_override is an object like {"SEA": 61.5}.');
  }
  return {
    rail_traction: traction === "average" ? null : traction,
    aircraft: aircraft === "unknown" ? null : aircraft,
    vessel_dwt: num(b, "vessel_dwt", 100, 500000),
    intensity_override: Object.fromEntries(Object.keys(override).map((k) => [k, num(override, k, 0, 1e6)])),
  };
}

function point(value) {
  if (value === undefined || value === null) {
    return {};
  }
  const p = typeof value === "string" ? { country_code: value } : value;
  if (!isObject(p)) {
    throw new CarbonError("invalid_point", 'from / to is a country code or {"country_code", "lat", "lng"}.');
  }
  const cc = textOr(own(p, "country_code")).trim().toUpperCase();
  if (cc && !/^[A-Z]{2}$/.test(cc)) {
    throw new CarbonError("invalid_point", "country_code must be a two-letter ISO 3166 code.");
  }
  return { country_code: cc || null, lat: num(p, "lat", -90, 90), lng: num(p, "lng", -180, 180) };
}

/** CO2e of one shipment. Send distance_km for a single leg, or legs: [{mode, distance_km, from, to}, ...]. */
export function calculate(shipment) {
  const b = shipment;
  if (!isObject(b)) {
    throw new CarbonError("invalid_shipment", "A shipment is an object with transport_mode and shipping_type.");
  }
  const [mode, stype, unit] = hierarchy(b);
  const c = cargo(b, mode, stype, unit);
  const opts = options(b);
  let raw = own(b, "legs");
  if (raw === undefined || raw === null) {
    raw = [{ mode, distance_km: own(b, "distance_km"), from: own(b, "from"), to: own(b, "to") }];
  } else if (["distance_km", "from", "to"].some((k) => !isMissing(own(b, k)))) {
    throw new CarbonError("conflicting_legs", "Send legs, or distance_km with from and to, not both.");
  }
  if (!Array.isArray(raw) || !raw.length || !raw.every(isObject)) {
    throw new CarbonError("invalid_legs", "legs must be a non-empty list of objects.");
  }
  const legs = raw.map((x) => {
    const leg = textOr(own(x, "mode")).trim().toUpperCase();
    if (!LEG_MODES.includes(leg)) {
      throw new CarbonError("invalid_leg_mode", `leg mode must be one of ${LEG_MODES.join(", ")}.`);
    }
    if (leg === "AIR" && mode !== "Air") {
      throw new CarbonError("invalid_leg_mode", "An AIR leg needs transport_mode Air.");
    }
    const from = point(own(x, "from"));
    const to = point(own(x, "to"));
    let km = num(x, "distance_km", 0.1, 50000);
    let gcd = km;
    if (leg === "AIR") {
      if ([from.lat, from.lng, to.lat, to.lng].every(known)) {
        gcd = haversineKm([from.lat, from.lng], [to.lat, to.lng]);
      }
      if (gcd === null) {
        throw new CarbonError("distance_required", "Air needs distance_km (great circle) or coordinates of both airports.");
      }
      if (gcd > 20040) {
        throw new CarbonError("invalid_distance_km", "A great circle is never longer than about 20,000 km. Split the flight into legs.");
      }
      km = gcd + RULES.AIR_GCD_UPLIFT_KM;
    } else if (km === null) {
      throw new CarbonError("distance_required", "Send distance_km. This library does not calculate routes.");
    }
    // As in the Python engine, a zero great circle falls back to the flown distance.
    return { mode: leg, distance_km: pyRound(km, 1), emissions: legEmissions(leg, km, mode, stype, c, opts, gcd || km, from, to) };
  });
  const wtw = pySum(legs.map((leg) => leg.emissions.co2e_kg.wtw));
  const ttw = pySum(legs.map((leg) => leg.emissions.co2e_kg.ttw));
  const km = pySum(legs.map((leg) => leg.distance_km));
  const total = { wtw: pyRound(wtw, 2), ttw: pyRound(ttw, 2), wtt: pyRound(wtw - ttw, 2) };
  const tkm = c.mass_t * km;
  const result = {
    transport_mode: mode, shipping_type: stype, transport_unit: unit, units: c.units,
    teu: c.teu, cargo_t: c.mass_t, cargo_basis: c.mass_basis,
  };
  if (c.chargeable_kg) {
    result.chargeable_kg = c.chargeable_kg;
  }
  return {
    method: METHOD,
    factor_set: FACTOR_SET,
    shipment: result,
    totals: { co2e_kg: total, distance_km: pyRound(km, 1), intensity_g_per_tkm: tkm ? pyRound(total.wtw * 1000 / tkm, 2) : null },
    legs,
  };
}
