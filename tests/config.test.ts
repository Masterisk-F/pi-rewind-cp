import { describe, it, expect } from "bun:test";
import { loadConfig } from "../src/config";

describe("loadConfig", () => {
  it("returns defaults for empty settings", () => {
    const c = loadConfig({});
    expect(c.enabled).toBe(true);
    expect(c.autoCheckpoint).toBe(true);
  });

  it("reads from pi-rewind-cp namespace", () => {
    const c = loadConfig({
      "pi-rewind-cp": {
        enabled: false,
        autoCheckpoint: false,
      },
    });
    expect(c.enabled).toBe(false);
    expect(c.autoCheckpoint).toBe(false);
  });

  it("partially overrides settings", () => {
    const c = loadConfig({
      "pi-rewind-cp": {
        enabled: false,
      },
    });
    expect(c.enabled).toBe(false);
    expect(c.autoCheckpoint).toBe(true);
  });
});
