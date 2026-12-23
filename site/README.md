# Open Freight CO2, the agentic website

Describe a freight shipment in plain words, or fill in the form, and get a CO2e estimate you can check. The AI model only reads the shipment from your words and calls the site's function. The number always comes from the open formulas of [open-freight-co2](https://github.com/Navo24S/open-freight-co2).

Results are estimates from default values, not verified carrier figures. The site does not calculate routes: you give the distance.

## What is here

| File | What it does |
|---|---|
| `index.html`, `styles.css`, `app.js` | The page: calculator, result, comparison of up to four shipments, factor table. Works with no assistant and no key. |
| `engine/engine.js`, `engine/factors.json` | The Python engine ported to a JavaScript module with no dependencies, and the same factors file, byte for byte. |
| `freight.js` | One shipment in, one figure out with its calculation line and source. The page, the assistant and the bridge all use it. |
| `open_freight_co2.hocon` | The agent network: a front assistant and a method expert. The `.network.json` file is built from it. |
| `site-actions.js` | The page's functions as actions for the assistant: three reads and two writes. |
| `bridge/` | The two reads that every other agentic website may call: `calculate_co2e` and `get_method`. |
| `site.js` | Starts the assistant in the page. |
| `runtime/` | The browser agent runtime from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), unchanged. |
| `tests/` | Tests with a scripted model, and the comparison with the Python engine. |

No action is irreversible: the site has no orders, payments or messages, and a visitor can undo each change on the page.

## Run it

It is a static site with relative paths, so any static host or subfolder works. Locally, with a clone of `agentic-web`:

```shell
node <agentic-web>/skills/agentify-website/scripts/serve_site.mjs . --port 8080
```

The assistant needs your own key for the model router, entered in the page's settings. No key is stored in these files. The calculator needs no key.

## Call it from another agentic website

Add the address of this folder and the network name to your agent's tools:

```
<address of this folder>/open_freight_co2
```

Both shared actions only read. They use public formulas and factors and see nothing of any visitor.

## Build and test

After a change to the `.hocon` file or the manifest:

```shell
node <agentic-web>/skills/agentify-website/scripts/build_network.mjs open_freight_co2.hocon --manifest agent-manifest.json
node --test "tests/*.test.mjs"
```

The parity test needs `python3` and uses the Python package in the parent folder, or another clone set in `OPEN_FREIGHT_CO2`. It compares 12,000 valid and 6,000 invalid random shipments with the Python engine. Without the package it is skipped.

## Licence

- The code is under Apache-2.0, see `LICENSE` and `NOTICE`. The licence does not cover the Navo name or logo.
- `runtime/` has its own licence, see `runtime/LICENSE.txt`.
- Default emission intensities are taken from the GLEC Framework v3.2, Smart Freight Centre, October 2025. They remain the work of Smart Freight Centre and are cited per table. This project is not affiliated with or endorsed by Smart Freight Centre.
- The style sheet names the fonts Switzer and Ranade but no font files are included. Without them the page uses the system font.
