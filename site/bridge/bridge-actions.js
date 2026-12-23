// The actions this site shares with other agent sites, through its action bridge.
// When another site's assistant calls this site, the bridge loads this file in a hidden
// frame on this site's origin, which has no page. Both actions only read: they use public
// formulas and public factors, and see nothing of any visitor. So every site may call them.
import { Freight } from "../freight.js";

/**
 * Shares the calculation and the method with every other agent site.
 */
class BridgeActions {
  static EVERY_SITE = ["*"];

  /**
   * Register the shared reads.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.calculateAction());
    actions.register(BridgeActions.methodAction());
  }

  // The names and inputs match the page's own actions, so the network's instructions fit
  // both.
  static calculateAction() {
    return {
      name: "calculate_co2e",
      description: "Calculate the CO2e of one shipment with the open formulas of Open Freight CO2. The only source of a CO2e number. Returns the total, the calculation line, the source and whether a value is our assumption, or ok false with what is missing. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: Freight.SHIPMENT_SCHEMA,
      execute: Freight.quote,
    };
  }

  static methodAction() {
    return {
      name: "get_method",
      description: "Read the formula, the rules, our assumptions, the limits and links. With a factor_id from a result, also that factor's value and cited source. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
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
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
