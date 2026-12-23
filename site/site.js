// Mounts the assistant inside the page. Based on the agentify-website skill's site.js.
// The page has no irreversible action and calls no partner site, so the template's
// confirmation dialog and consent handling are left out. The runtime's own stay in place.

/**
 * Boots the browser runtime in the page's assistant section.
 */
export class AssistantMount {
  /** The first chat message once the visitor has a key. */
  static GREETING = "Tell me what you ship, how it travels and the distance in km. I will get the CO2e from the site's open formulas and show where it comes from. I can also compare up to four shipments.";

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const { engine } = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      const needsKey = AssistantMount.needsKey(engine);
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings below. The calculator works without it."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Tell whether the chat needs the visitor's key before it can answer. This is the same
   * test as the runtime's "API key required" badge in runtime/ui.js.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /** Replace the runtime's general first chat message with GREETING. */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }
}

// Boot only in a browser. Node tests import this file without a window.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
