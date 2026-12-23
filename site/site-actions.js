// Registers this website's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Every action wraps a function the page itself uses. None is irreversible: the site has
// no orders, payments or messages, and the visitor can undo each write on the page.
import { App } from "./app.js";
import { Freight } from "./freight.js";

/**
 * Describes the site's operations as actions the agents can call.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.calculateAction());
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.methodAction());
    actions.register(SiteActions.addAction());
    actions.register(SiteActions.clearAction());
  }

  static calculateAction() {
    return {
      name: "calculate_co2e",
      description: "Calculate the CO2e of one shipment with the site's open formulas. Changes nothing on the page. The only source of a CO2e number. Returns the total, the calculation line, the source and whether a value is our assumption, or ok false with what is missing.",
      effect: "read",
      inputSchema: Freight.SHIPMENT_SCHEMA,
      execute: Freight.quote,
    };
  }

  static readStateAction() {
    return {
      name: "get_page_state",
      description: "Read what the visitor sees now: the calculator's last result, the shipments in the comparison panel with their factor_id, and what this page cannot do. Call it before answering about a number already on the page, in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.readState,
    };
  }

  static readState() {
    return App.page.getState();
  }

  static methodAction() {
    return {
      name: "get_method",
      description: "Read the formula, the rules, our assumptions, the limits and links. With a factor_id from a result, also that factor's value and cited source. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          factor_id: {
            type: "string",
            description: "The factor_id of a result, such as air_long.",
          },
        },
      },
      execute: Freight.method,
    };
  }

  static addAction() {
    return {
      name: "add_to_comparison",
      description: "Calculate one to four shipments and show them side by side in the page's comparison panel. Call it only when the visitor asks to compare or to show shipments on the page. Adds all or none, and returns the panel's shipments with their numbers, or ok false with a reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["shipments"],
        properties: {
          shipments: {
            type: "array",
            minItems: 1,
            maxItems: 4,
            items: Freight.SHIPMENT_SCHEMA,
          },
        },
      },
      execute: SiteActions.add,
    };
  }

  static add(args) {
    return App.page.addToComparison(args.shipments);
  }

  static clearAction() {
    return {
      name: "clear_comparison",
      description: "Remove every shipment from the comparison panel. Call it only when the visitor asks to clear it or to start a new comparison.",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.clear,
    };
  }

  static clear() {
    return App.page.clearComparison();
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
