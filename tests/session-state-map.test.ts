import { describe, it, expect } from "bun:test";
import { SessionStateMap } from "../src/session-state-map";

describe("SessionStateMap", () => {
  it("get with factory creates and caches", () => {
    const m = new SessionStateMap<number>();
    const f = () => 42;
    expect(m.get("a", f)).toBe(42);
    expect(m.get("a", f)).toBe(42);
    expect(m.size).toBe(1);
  });

  it("getOrUndefined returns state if exists", () => {
    const m = new SessionStateMap<string>();
    m.set("a", "hello");
    expect(m.getOrUndefined("a")).toBe("hello");
    expect(m.getOrUndefined("b")).toBeUndefined();
  });

  it("set overwrites existing value", () => {
    const m = new SessionStateMap<number>();
    m.set("a", 1);
    m.set("a", 2);
    expect(m.get("a", () => 99)).toBe(2);
  });

  it("delete removes state", () => {
    const m = new SessionStateMap<number>();
    m.set("a", 1);
    expect(m.delete("a")).toBe(true);
    expect(m.delete("a")).toBe(false);
    expect(m.has("a")).toBe(false);
  });

  it("has returns correct status", () => {
    const m = new SessionStateMap<number>();
    expect(m.has("a")).toBe(false);
    m.set("a", 1);
    expect(m.has("a")).toBe(true);
  });

  it("clear removes all", () => {
    const m = new SessionStateMap<number>();
    m.set("a", 1);
    m.set("b", 2);
    m.clear();
    expect(m.size).toBe(0);
    expect(m.has("a")).toBe(false);
  });
});
