import { describe, it, expect } from "bun:test";
import { loadConfig } from "../src/config";

describe("loadConfig", () => {
  it("returns defaults for empty settings", () => {
    const c = loadConfig({});
    expect(c.enabled).toBe(true);
    expect(c.autoCheckpoint).toBe(true);
    expect(c.restoreOnTree).toBe("ask");
    expect(c.exclude).toContain(".git");
    expect(c.exclude).toContain("node_modules/");
  });

  it("reads from pi-rewind-cow namespace", () => {
    const c = loadConfig({
      "pi-rewind-cow": {
        enabled: false,
        autoCheckpoint: false,
        restoreOnTree: "never",
        exclude: ["custom/"],
      },
    });
    expect(c.enabled).toBe(false);
    expect(c.autoCheckpoint).toBe(false);
    expect(c.restoreOnTree).toBe("never");
    expect(c.exclude).toContain("custom/");
    expect(c.exclude).toContain(".git"); // defaults still present
  });

  it("handles include patterns", () => {
    const c = loadConfig({
      "pi-rewind-cow": {
        include: ["keep-me.txt"],
        exclude: ["tmp/**"],
      },
    });
    // include patterns become negated excludes
    expect(c.exclude).toContain("!keep-me.txt");
    expect(c.exclude).toContain("tmp/**");
  });

  it("validates maxFileMB", () => {
    const c1 = loadConfig({ "pi-rewind-cow": { maxFileMB: 10 } });
    expect(c1.maxFileBytes).toBe(10 * 1024 * 1024);

    const c2 = loadConfig({ "pi-rewind-cow": { maxFileMB: 0 } });
    expect(c2.maxFileBytes).toBeUndefined();

    const c3 = loadConfig({});
    expect(c3.maxFileBytes).toBeUndefined();
  });
});
