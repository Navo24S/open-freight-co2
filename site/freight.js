// Everything the page, the assistant and other sites share: one shipment in, one checked
// CO2e figure out, with its calculation line and source. No DOM here, so the bridge
// (bridge/bridge-actions.js) and the tests use the same code as the page.
//
// The number always comes from engine/engine.js and engine/factors.json.
import { CONTAINERS, CarbonError, DATA, FACTOR_SET, METHOD, RORO_UNITS, RULES, ULD_UNITS, calculate } from "./engine/engine.js";

const REPOSITORY = "https://github.com/Navo24S/open-freight-co2";

const MODES = ["Sea", "Air", "Road", "Rail"];

/** The 12 shipping types. Rail FWL and FTL are one type with two load patterns. */
const TYPES = {
  Sea: { FCL: "Full container (FCL)", LCL: "Part container (LCL)", Bulk: "Dry bulk", RoRo: "Roll-on/roll-off (RoRo)" },
  Air: { Aircargo: "General air cargo", ULD: "Unit load device (ULD)" },
  Road: { FTL: "Full truck (FTL)", LTL: "Part load (LTL)", FCL: "Container by truck (FCL)" },
  Rail: { FCL: "Container by rail (FCL)", FWL: "Full wagon (FWL)", FTL: "Block train (FTL)", LWL: "Part wagon (LWL)" },
};

const DISCLAIMER = "Estimate from default values, not a verified carrier figure.";

/** Ports on two coasts: the engine picks the coast by longitude. */
const COASTS = {
  "US-EAST": { country_code: "US", lng: -75 },
  "US-WEST": { country_code: "US", lng: -120 },
  "CA-EAST": { country_code: "CA", lng: -64 },
  "CA-WEST": { country_code: "CA", lng: -123 },
};

/** The shipment fields a caller may send. Anything else is refused. */
const FIELDS = ["transport_mode", "shipping_type", "transport_unit", "units", "weight_kg", "distance_km", "from", "to",
  "aircraft", "rail_traction", "vessel_dwt"];

const isMissing = (value) => value === undefined || value === null || value === "";

/** Error codes of the engine -> the field the visitor can correct. */
const ERROR_FIELDS = { weight_required: "weight_kg", distance_required: "distance_km", invalid_weight: "weight_kg", invalid_point: "from" };

/**
 * Quotes one shipment and explains the method, with the open formulas.
 */
export class Freight {
  static MODES = MODES;
  static TYPES = TYPES;
  static CONTAINERS = Object.keys(CONTAINERS);
  static RORO_UNITS = Object.keys(RORO_UNITS).map((unit) => unit.charAt(0) + unit.slice(1).toLowerCase());
  static ULD_UNITS = ULD_UNITS;
  static DISCLAIMER = DISCLAIMER;
  static REPOSITORY = REPOSITORY;

  /**
   * The input of one shipment, as a JSON schema. The page action and the bridge share it.
   * Distance and weight are not "required" here on purpose: when one is missing, the site
   * answers with a plain reason to pass on, which is safer than a model filling the gap.
   */
  static SHIPMENT_SCHEMA = {
    type: "object",
    additionalProperties: false,
    required: ["transport_mode", "shipping_type"],
    properties: {
      transport_mode: { type: "string", enum: MODES, description: "How it travels." },
      shipping_type: {
        type: "string",
        enum: ["FCL", "LCL", "Bulk", "RoRo", "Aircargo", "ULD", "FTL", "LTL", "FWL", "LWL"],
        description: "Sea: FCL full container, LCL part load, Bulk, RoRo. Air: Aircargo, ULD. Road: FTL full truck, LTL part load, FCL container. Rail: FCL container, FWL full wagon, FTL block train, LWL part wagon.",
      },
      distance_km: { type: "number", description: "Only the distance the visitor gave, in km. Leave it out when they gave none. Never estimate it. For air, without the 95 km the site adds." },
      weight_kg: { type: "number", description: "Only the total cargo weight the visitor gave, in kg (1 tonne = 1000). Leave it out when they gave none." },
      from: { type: "string", description: "Origin country, two-letter ISO code such as CN. For a US or Canadian port with a known coast: US-EAST, US-WEST, CA-EAST, CA-WEST." },
      to: { type: "string", description: "Destination country, same codes." },
      transport_unit: { type: "string", description: "FCL: 20'st, 40'st, 40'hc, 45'hc, 20'rf, 40'rf (rf is refrigerated). RoRo: Truck, Trailer, Lorry, Van, Car, Plant. ULD: AKE, PMC, PAG." },
      units: { type: "integer", description: "Number of containers or vehicles, 1 if not said." },
      aircraft: { type: "string", enum: ["unknown", "freighter", "belly"], description: "Air only, if the visitor said it." },
      rail_traction: { type: "string", enum: ["average", "electric", "diesel"], description: "Rail only, if the visitor said it." },
      vessel_dwt: { type: "number", description: "Bulk only: ship size in dwt, if the visitor said it." },
    },
  };

  /** Format a number for people: 7166.86 -> "7,166.86". */
  static number(value, digits = 2) {
    return value.toLocaleString("en-US", { maximumFractionDigits: digits });
  }

  /** Format a CO2e mass: always two decimals, in kg. */
  static kg(value) {
    return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg CO2e`;
  }

  /** Tell whether this type cannot be calculated without a cargo weight. */
  static needsWeight(type) {
    return type !== "FCL" && type !== "RoRo";
  }

  /**
   * Calculate one shipment.
   *
   * :param input: The shipment, with the fields of SHIPMENT_SCHEMA.
   * :return: {ok: true, co2e_kg, calculation, source, ...}, or {ok: false, reason, field}
   *   when something is missing or wrong.
   */
  static quote(input) {
    const shipment = {};
    for (const key of FIELDS) {
      if (!isMissing(input[key])) {
        shipment[key] = input[key];
      }
    }
    const missing = Freight.missing(shipment);
    if (missing) {
      return missing;
    }
    try {
      const result = calculate({ ...shipment, from: Freight.point(shipment.from), to: Freight.point(shipment.to) });
      return Freight.describe(shipment, result);
    } catch (error) {
      if (!(error instanceof CarbonError)) {
        throw error;
      }
      return {
        ok: false,
        code: error.code,
        field: ERROR_FIELDS[error.code] || error.code.replace(/^invalid_/, ""),
        reason: error.message,
      };
    }
  }

  /** The refusal for a missing distance or weight, naming everything missing at once. */
  static missing(shipment) {
    const lacks = [];
    if (isMissing(shipment.distance_km)) {
      lacks.push(["distance_km", "the distance in km"]);
    }
    if (isMissing(shipment.weight_kg) && Freight.needsWeight(shipment.shipping_type)) {
      lacks.push(["weight_kg", "the cargo weight"]);
    }
    if (!lacks.length) {
      return null;
    }
    const note = lacks[0][0] === "distance_km" ? " This site does not calculate routes and does not guess a distance." : " This site does not guess a weight.";
    return {
      ok: false,
      code: lacks[0][0] === "distance_km" ? "distance_required" : "weight_required",
      field: lacks[0][0],
      missing: lacks.map(([field]) => field),
      reason: `Please give ${lacks.map(([, words]) => words).join(" and ")}.${note}`,
    };
  }

  /** A country code, or a coast code, as the engine's from / to. */
  static point(code) {
    if (isMissing(code)) {
      return undefined;
    }
    const key = String(code).trim().toUpperCase();
    return Object.hasOwn(COASTS, key) ? COASTS[key] : key;
  }

  /** Turn an engine result into the plain record the page and the agents show. */
  static describe(shipment, result) {
    const { emissions, distance_km: flownKm } = result.legs[0];
    const factorId = emissions.intensity.factor_id;
    const factor = Freight.factor(factorId);
    const multipliers = emissions.notes.flatMap((note) => {
      const found = / x(\d+(?:\.\d+)?)/.exec(note);
      return found ? [Number(found[1])] : [];
    });
    const about = result.shipment;
    const tare = (about.transport_mode === "Road" || about.transport_mode === "Rail") && about.shipping_type === "FCL"
      ? CONTAINERS[about.transport_unit][1] * about.units
      : 0;
    const load = emissions.activity_unit === "TEU km"
      ? `${Freight.number(about.teu)} TEU`
      : tare ? `(${Freight.number(about.cargo_t, 4)} + ${Freight.number(tare)}) t` : `${Freight.number(about.cargo_t, 4)} t`;
    const distance = about.transport_mode === "Air"
      ? `(${Freight.number(flownKm - RULES.AIR_GCD_UPLIFT_KM, 1)} + ${RULES.AIR_GCD_UPLIFT_KM}) km`
      : `${Freight.number(flownKm, 1)} km`;
    const total = result.totals.co2e_kg;
    const line = [load, distance, `${Freight.number(factor.g_per_unit, 3)} g`, ...multipliers.map((m) => Freight.number(m, 3))].join(" x ");
    const usesDefaultWeight = about.cargo_basis !== "declared";
    return {
      ok: true,
      title: about.shipping_type === "Aircargo" ? "Air cargo" : `${about.transport_mode} ${about.shipping_type}`,
      route: [shipment.from, shipment.to].some((end) => !isMissing(end))
        ? `${shipment.from ? String(shipment.from).toUpperCase() : "not given"} to ${shipment.to ? String(shipment.to).toUpperCase() : "not given"}`
        : "countries not given",
      load: Freight.loadText(about),
      distance_km: shipment.distance_km,
      co2e_kg: total.wtw,
      co2e_text: Freight.kg(total.wtw),
      calculation: line,
      activity: `${Freight.number(emissions.activity, 1)} ${emissions.activity_unit}`,
      intensity: `${Freight.number(emissions.intensity.value, 3)} ${emissions.intensity.unit}`,
      vehicle_burn_kg: total.ttw,
      fuel_supply_kg: total.wtt,
      factor_id: factorId,
      factor: emissions.intensity.class,
      source: emissions.intensity.source,
      assumption: emissions.intensity.assumption,
      assumption_reason: emissions.intensity.assumption ? Freight.assumptionReason(factorId, emissions.notes) : null,
      weight_basis: usesDefaultWeight ? about.cargo_basis : "given by the user",
      default_weight: usesDefaultWeight,
      notes: emissions.notes,
      factor_set: FACTOR_SET,
      cargo_t: about.cargo_t,
      shipment,
      disclaimer: DISCLAIMER,
    };
  }

  /** What travels, in words: "2 x 40'hc, 20 t" or "1,000 kg". */
  static loadText(about) {
    const weight = about.cargo_t >= 10 ? `${Freight.number(about.cargo_t, 3)} t` : `${Freight.number(about.cargo_t * 1000, 1)} kg`;
    return about.transport_unit ? `${about.units} x ${about.transport_unit}, ${weight}` : weight;
  }

  /** Why a result is marked as our assumption, in the words of docs/METHODOLOGY.md. */
  static assumptionReason(factorId, notes) {
    const reasons = [];
    if (factorId.startsWith("sea_bulk")) {
      reasons.push("No ship size was given, so we picked the bulk carrier class from the cargo size.");
    }
    if (factorId === "sea_roro" || factorId === "sea_vehicle_carrier") {
      reasons.push("The Ro-Ro vessel size is our choice.");
    }
    if (["road_ltl", "road_cn_ltl", "road_in_ltl"].includes(factorId)) {
      reasons.push("The truck size for part loads is our choice.");
    }
    if (factorId === "rail_container_average") {
      reasons.push("The traction is unknown, so we mix 62% electric and 38% diesel.");
    }
    for (const note of notes) {
      if (note.startsWith("part wagon")) {
        reasons.push("The x1.25 for a part wagon is ours.");
      } else if (note.startsWith("block train")) {
        reasons.push("The x0.9 for a block train is ours.");
      } else if (note.startsWith("no GLEC")) {
        reasons.push("No GLEC default matched this place, so European values are used.");
      } else if (note.startsWith("US or Canada port")) {
        reasons.push("The coast was not given, so the East Coast is assumed.");
      }
    }
    return reasons.join(" ");
  }

  /**
   * Look up one emission factor by its id.
   *
   * :param id: A factor id from a result, such as air_long or sea_lane_asia_neu_dry_tkm.
   * :return: The factor with its value, unit, label and source, or null when there is none.
   */
  static factor(id) {
    if (Object.hasOwn(DATA.factors, id)) {
      const f = DATA.factors[id];
      return { factor_id: id, label: f.label, g_per_unit: f.g, unit: `g CO2e / ${f.unit}`, source: f.src, assumption: f.assumption };
    }
    // The engine names the industry average per tonne sea_container_teu_tkm. The table names it sea_container_tkm.
    const average = /^(sea_container(?:_reefer)?)_teu_tkm$/.exec(id);
    if (average) {
      return { ...Freight.factor(`${average[1]}_tkm`), factor_id: id };
    }
    const found = /^sea_lane_(.+)_(dry|reefer)(_tkm)?$/.exec(id);
    if (!found || !Object.hasOwn(DATA.container_trade_lanes, found[1])) {
      return null;
    }
    const lane = DATA.container_trade_lanes[found[1]];
    const perTonne = Boolean(found[3]);
    const kind = found[2] === "dry" ? "Dry" : "Reefer";
    const perTeu = lane[found[2]].wtw;
    return {
      factor_id: id,
      label: `Container ship, ${lane.label} (${found[2]})${perTonne ? ", per tonne" : ""}`,
      g_per_unit: perTonne ? Number((perTeu / 10).toFixed(3)) : perTeu,
      unit: `g CO2e / ${perTonne ? "t km" : "TEU km"}`,
      source: `GLEC Framework v3.2, Module 2 §3, Table ${lane.glec_table}, trade lane ${lane.label}, ${kind}${perTonne ? " / 10 t per TEU" : ""}`,
      assumption: false,
    };
  }

  /** Every factor in factors.json for one transport mode, for the page's table. */
  static factorsFor(mode) {
    const prefix = `${mode.toLowerCase()}_`;
    const ids = Object.keys(DATA.factors).filter((id) => id.startsWith(prefix));
    if (mode === "Sea") {
      for (const lane of Object.keys(DATA.container_trade_lanes)) {
        ids.push(`sea_lane_${lane}_dry`, `sea_lane_${lane}_reefer`);
      }
    }
    return ids.map(Freight.factor);
  }

  /**
   * Explain the method, and one factor when its id is given.
   *
   * :param input: {factor_id} or {}.
   * :return: The formula, rules, assumptions and limits, and the factor's value and source.
   */
  static method(input = {}) {
    const answer = {
      ok: true,
      formula: "CO2e = activity x intensity. Activity is cargo mass (t) x distance (km), or TEU x distance for sea FCL. Intensity is grams of CO2e per t km or TEU km, well-to-wheel.",
      standard: METHOD,
      factor_set: FACTOR_SET,
      rules: [
        "Air: 95 km is added to the great-circle distance of each flight. Under 1,500 km the short-haul value is used, above it the long-haul value.",
        "Sea FCL: the value of the container trade lane between the two countries. Sea LCL: the same value at 10 t per TEU.",
        "Road and rail containers: the empty container's weight is added to the cargo.",
        "Temperature control: x1.12 on road and rail. The North American road and the sea reefer values already include it.",
        "Road in Asia and Africa: x1.22 on the European value. China and India have their own values.",
        "Unknown trade lane: the GLEC industry average.",
      ],
      our_assumptions: [
        "Part-load (LTL) truck size and Ro-Ro vessel size",
        "Bulk carrier class when the ship size is not given",
        "Container train with unknown traction: 62% electric, 38% diesel",
        "Block train x0.9 and part wagon x1.25",
        "European values for road or rail where no GLEC default matched or no country is given",
        "The East Coast for US and Canadian ports when the coast is not given",
      ],
      limits: [
        DISCLAIMER,
        "Terminals, warehouses and other hubs are not included.",
        "Routes are not calculated. The distance given decides the quality of the result.",
      ],
      links: { code: REPOSITORY, method: `${REPOSITORY}/blob/main/docs/METHODOLOGY.md`, factors: `${REPOSITORY}/blob/main/open_freight_co2/data/factors.json` },
    };
    if (!isMissing(input.factor_id)) {
      const factor = Freight.factor(String(input.factor_id));
      if (!factor) {
        return { ok: false, field: "factor_id", reason: "There is no factor with this id. Use the factor_id from a result." };
      }
      answer.factor = factor;
    }
    return answer;
  }
}
