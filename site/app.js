// The page: the calculator form, the result, the comparison and the factor table.
// The assistant uses the same functions through site-actions.js, so there is one set of
// rules. The page works with no assistant and no key.
import { COUNTRY_CODES } from "./countries.js";
import { Freight } from "./freight.js";

const find = (id) => document.querySelector(`#${id}`);

/** Make an element with a class and text or children. */
function make(tag, className, content) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (Array.isArray(content)) {
    element.append(...content.filter(Boolean));
  } else if (content !== undefined) {
    element.textContent = content;
  }
  return element;
}

function option(label, value) {
  const element = document.createElement("option");
  element.textContent = label;
  element.value = value;
  return element;
}

/** Which form field shows a refusal about which shipment field. */
const FIELD_INPUTS = {
  distance_km: "distance", weight_kg: "weight", weight: "weight", units: "units", transport_unit: "unit",
  vessel_dwt: "dwt", from: "from", to: "to",
};

/**
 * Holds what the page shows: the last result and up to four compared shipments.
 */
class FreightPage {
  static MAX = 4;

  constructor() {
    this.result = null;
    this.comparison = [];
    this.nextId = 1;
    this.mode = "Sea";
    this.factorMode = "Air";
    this.fillCountries();
    for (const mode of Freight.MODES) {
      find(`mode-${mode.toLowerCase()}`).addEventListener("change", () => this.setMode(mode));
      find(`factors-${mode.toLowerCase()}`).addEventListener("change", () => this.showFactors(mode));
    }
    find("type").addEventListener("change", () => this.showFields());
    find("calculator").addEventListener("submit", (event) => {
      event.preventDefault();
      this.submitForm();
    });
    find("add-result").addEventListener("click", () => this.addResult());
    find("example").addEventListener("click", () => this.showExample());
    find("clear-comparison").addEventListener("click", () => this.clearComparison());
    this.setMode("Sea");
    this.renderResult();
    this.renderComparison();
    this.showFactors("Air");
  }

  // ---- The form ----

  fillCountries() {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    const countries = COUNTRY_CODES.map((code) => [names.of(code), code]);
    for (const [code, coast] of [["US", "East or Gulf Coast"], ["US", "West Coast"], ["CA", "East Coast"], ["CA", "West Coast"]]) {
      countries.push([`${names.of(code)}, ${coast}`, `${code}-${coast.split(" ")[0].toUpperCase()}`]);
    }
    countries.sort((a, b) => a[0].localeCompare(b[0], "en"));
    for (const id of ["from", "to"]) {
      find(id).replaceChildren(option("Not given", ""), ...countries.map(([name, code]) => option(name, code)));
    }
  }

  setMode(mode) {
    this.mode = mode;
    for (const other of Freight.MODES) {
      find(`mode-${other.toLowerCase()}`).checked = other === mode;
    }
    const types = Object.entries(Freight.TYPES[mode]);
    find("type").replaceChildren(...types.map(([value, label]) => option(label, value)));
    find("type").value = types[0][0];
    this.showFields();
  }

  /** Show only the fields this shipping type uses. */
  showFields() {
    const type = find("type").value;
    const units = type === "FCL" ? Freight.CONTAINERS.filter((unit) => this.mode !== "Road" || unit !== "45'hc")
      : type === "RoRo" ? Freight.RORO_UNITS
        : type === "ULD" ? Freight.ULD_UNITS : [];
    find("field-unit").hidden = units.length === 0;
    find("field-units").hidden = type !== "FCL" && type !== "RoRo";
    find("unit-label").textContent = type === "FCL" ? "Container" : type === "RoRo" ? "Vehicle" : "ULD type";
    find("unit").replaceChildren(...units.map((unit) => option(unit, unit)));
    find("unit").value = type === "FCL" ? "40'hc" : type === "ULD" ? "PMC" : units[0] || "";
    find("field-aircraft").hidden = this.mode !== "Air";
    find("field-traction").hidden = this.mode !== "Rail";
    find("field-dwt").hidden = type !== "Bulk";
    find("weight-unit").value = type === "Bulk" ? "t" : "kg";
    const optional = !Freight.needsWeight(type);
    find("weight-optional").hidden = !optional;
    find("weight-help").textContent = !optional ? "Actual weight, not chargeable weight."
      : this.mode === "Sea" && type === "FCL" ? "Sea FCL is counted per container, so the weight does not change the result."
        : "Without it, a default load is used and named in the result.";
    find("distance-help").textContent = this.mode === "Air"
      ? "Great-circle distance between the airports. We add 95 km per flight."
      : "You give the distance. This page does not calculate routes.";
    this.showError(null);
  }

  /** The form as a shipment. Fields the type does not use are left out. */
  readForm() {
    const shipment = { transport_mode: this.mode, shipping_type: find("type").value };
    const take = (key, id, fieldId) => {
      const value = String(find(id).value || "").trim().replaceAll(",", "");
      if (value && !find(fieldId || `field-${id}`).hidden) {
        shipment[key] = value;
      }
    };
    take("transport_unit", "unit");
    take("units", "units");
    take("distance_km", "distance");
    take("from", "from");
    take("to", "to");
    take("aircraft", "aircraft");
    take("rail_traction", "traction");
    take("vessel_dwt", "dwt");
    take("weight_kg", "weight");
    if (shipment.weight_kg && find("weight-unit").value === "t" && Number.isFinite(Number(shipment.weight_kg))) {
      shipment.weight_kg = Number((Number(shipment.weight_kg) * 1000).toPrecision(12));
    }
    for (const key of ["units", "distance_km", "weight_kg", "vessel_dwt"]) {
      if (shipment[key] !== undefined && Number.isFinite(Number(shipment[key]))) {
        shipment[key] = Number(shipment[key]);
      }
    }
    return shipment;
  }

  submitForm() {
    const quote = Freight.quote(this.readForm());
    if (!quote.ok) {
      this.showError(quote);
      return quote;
    }
    this.showError(null);
    this.result = quote;
    this.renderResult();
    return quote;
  }

  /** Show a refusal under the form and mark its field, or clear both. */
  showError(refusal) {
    for (const id of new Set(Object.values(FIELD_INPUTS))) {
      find(id).setAttribute("aria-invalid", "false");
    }
    find("form-error").textContent = refusal ? refusal.reason : "";
    find("form-error").hidden = !refusal;
    const input = refusal && find(FIELD_INPUTS[refusal.field] || "distance");
    if (input) {
      input.setAttribute("aria-invalid", "true");
      input.focus();
    }
  }

  // ---- The result ----

  static assumptionBadge(quote) {
    return quote.assumption
      ? make("span", "mini-badge warning", "Our assumption")
      : make("span", "mini-badge neutral", "GLEC default value");
  }

  static facts(pairs) {
    const list = make("dl", "facts");
    for (const [label, value] of pairs) {
      if (value) {
        list.append(make("div", "", [make("dt", "", label), make("dd", "", value)]));
      }
    }
    return list;
  }

  static calculation(quote) {
    return make("p", "calculation", [make("span", "", `${quote.calculation} `), make("span", "nowrap", `= ${quote.co2e_text}`)]);
  }

  renderResult() {
    const quote = this.result;
    find("result-empty").hidden = Boolean(quote);
    find("result-body").hidden = !quote;
    find("add-result").hidden = !quote;
    if (!quote) {
      return;
    }
    const total = make("div", "kpi hero", [
      make("span", "lbl", `${quote.title}, ${quote.load}, ${quote.route}`),
      make("span", "val", quote.co2e_text),
      make("span", "meta", quote.disclaimer),
    ]);
    find("result-body").replaceChildren(...[
      total,
      make("div", "badges", [FreightPage.assumptionBadge(quote)]),
      quote.assumption ? make("p", "assumption-note", quote.assumption_reason) : null,
      make("h3", "", "How it is calculated"),
      FreightPage.calculation(quote),
      FreightPage.facts([
        ["Activity", quote.activity],
        ["Intensity", quote.intensity],
        ["Factor", quote.factor],
        ["Source", quote.source],
        ["Weight", quote.default_weight ? quote.weight_basis : ""],
        ["Rules applied", quote.notes.join("; ")],
        ["Burned in transport", Freight.kg(quote.vehicle_burn_kg)],
        ["Fuel and power supply", Freight.kg(quote.fuel_supply_kg)],
      ]),
    ].filter(Boolean));
  }

  addResult() {
    if (this.result) {
      const answer = this.addToComparison([this.result.shipment]);
      find("comparison-status").textContent = answer.ok ? "" : answer.reason;
    }
  }

  // ---- The comparison ----

  /**
   * Put shipments into the comparison panel. Either all are added or none.
   *
   * :param shipments: One to four shipments.
   * :return: {ok: true, comparison}, or {ok: false, reason, field} and nothing changes.
   */
  addToComparison(shipments) {
    const fresh = [];
    const known = new Set(this.comparison.map((entry) => JSON.stringify(entry.quote.shipment)));
    for (const [index, shipment] of shipments.entries()) {
      const quote = Freight.quote(shipment);
      if (!quote.ok) {
        const which = shipments.length > 1 ? `Shipment ${index + 1}: ` : "";
        return { ...quote, reason: `${which}${quote.reason}` };
      }
      const key = JSON.stringify(quote.shipment);
      if (!known.has(key)) {
        known.add(key);
        fresh.push(quote);
      }
    }
    if (this.comparison.length + fresh.length > FreightPage.MAX) {
      return {
        ok: false,
        field: "shipments",
        reason: `The comparison holds up to ${FreightPage.MAX} shipments and has ${this.comparison.length} now. Clear it, or remove one first.`,
      };
    }
    for (const quote of fresh) {
      this.comparison.push({ id: this.nextId, quote });
      this.nextId += 1;
    }
    this.renderComparison();
    this.revealComparison();
    return { ok: true, added: fresh.length, already_there: shipments.length - fresh.length, comparison: this.comparisonState() };
  }

  /** Empty the comparison panel. */
  clearComparison() {
    const removed = this.comparison.length;
    this.comparison = [];
    this.renderComparison();
    return { ok: true, removed, comparison: [] };
  }

  remove(id) {
    this.comparison = this.comparison.filter((entry) => entry.id !== id);
    this.renderComparison();
  }

  /** On a wide screen the chat stays put beside the page, so bring the panel into view. */
  revealComparison() {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1100px)").matches) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      find("comparison").scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "nearest" });
    }
  }

  showExample() {
    this.clearComparison();
    this.addToComparison([
      { transport_mode: "Air", shipping_type: "Aircargo", weight_kg: 1000, distance_km: 9000, from: "CN", to: "DE" },
      { transport_mode: "Sea", shipping_type: "LCL", weight_kg: 1000, distance_km: 20000, from: "CN", to: "DE" },
    ]);
  }

  renderComparison() {
    const entries = this.comparison;
    find("comparison-empty").hidden = entries.length > 0;
    find("comparison-list").hidden = entries.length === 0;
    find("clear-comparison").hidden = entries.length === 0;
    find("comparison-status").textContent = "";
    find("comparison-summary").textContent = this.summary();
    const highest = Math.max(...entries.map((entry) => entry.quote.co2e_kg), 0);
    find("comparison-list").replaceChildren(...entries.map((entry) => this.comparisonCard(entry, highest)));
  }

  /** One sentence on the difference, only when the loads can be compared. */
  summary() {
    if (this.comparison.length === 0) {
      return "";
    }
    if (this.comparison.length === 1) {
      return "Add at least one more shipment to compare.";
    }
    const quotes = this.comparison.map((entry) => entry.quote);
    if (new Set(quotes.map((quote) => quote.cargo_t)).size > 1) {
      return "These shipments carry different weights, so the totals are not like for like.";
    }
    const sorted = [...quotes].sort((a, b) => a.co2e_kg - b.co2e_kg);
    const [low, high] = [sorted[0], sorted.at(-1)];
    if (low.co2e_kg === high.co2e_kg || low.co2e_kg === 0) {
      return "";
    }
    const times = high.co2e_kg / low.co2e_kg;
    return `Lowest: ${low.title}, ${low.co2e_text}. ${high.title} is ${Freight.number(times, times < 10 ? 1 : 0)} times that.`;
  }

  comparisonCard(entry, highest) {
    const { quote } = entry;
    const fill = make("span", "bar-fill");
    fill.style.width = `${highest ? Math.max(0.5, (quote.co2e_kg / highest) * 100) : 0}%`;
    const bar = make("span", "bar", [fill]);
    bar.setAttribute("aria-hidden", "true");
    const button = make("button", "mini-btn tertiary sm", "Remove");
    button.type = "button";
    button.setAttribute("aria-label", `Remove ${quote.title}, ${quote.co2e_text}`);
    button.addEventListener("click", () => this.remove(entry.id));
    return make("li", "compared", [
      make("h3", "", quote.title),
      make("p", "compared-load", `${quote.load}, ${quote.route}, ${Freight.number(quote.distance_km, 1)} km`),
      make("div", "kpi", [make("span", "val", quote.co2e_text)]),
      bar,
      make("div", "badges", [FreightPage.assumptionBadge(quote)]),
      quote.assumption ? make("p", "assumption-note", quote.assumption_reason) : null,
      FreightPage.calculation(quote),
      make("p", "compared-source", quote.source),
      button,
    ]);
  }

  // ---- The factor table ----

  showFactors(mode) {
    this.factorMode = mode;
    for (const other of Freight.MODES) {
      find(`factors-${other.toLowerCase()}`).checked = other === mode;
    }
    find("factor-rows").replaceChildren(...Freight.factorsFor(mode).map((factor) => make("tr", "", [
      make("td", "k wrap", factor.label),
      make("td", "num", Freight.number(factor.g_per_unit, 3)),
      make("td", "", factor.unit),
      make("td", "wrap source", factor.source),
      make("td", "", [factor.assumption ? make("span", "mini-badge warning", "Our assumption") : make("span", "mini-badge neutral", "GLEC default value")]),
    ])));
  }

  // ---- For the assistant ----

  static brief(quote) {
    const { title, load, route, distance_km, co2e_text, calculation, factor_id, source, assumption, assumption_reason } = quote;
    return { title, load, route, distance_km, co2e_text, calculation, factor_id, source, assumption, assumption_reason };
  }

  comparisonState() {
    return this.comparison.map((entry) => FreightPage.brief(entry.quote));
  }

  /** What the visitor sees now, as plain data. */
  getState() {
    return {
      calculator_result: this.result ? FreightPage.brief(this.result) : null,
      comparison: this.comparisonState(),
      comparison_limit: FreightPage.MAX,
      page_cannot: "Calculate routes or distances, give prices, give verified carrier figures, issue certificates or sell offsets.",
      code: Freight.REPOSITORY,
    };
  }
}

/** The page object the assistant's actions use. */
export class App {
  static page = new FreightPage();
}
