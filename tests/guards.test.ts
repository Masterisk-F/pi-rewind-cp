import { describe, it, expect } from "bun:test";
import { isRecord, isString, isNumber, isBoolean, isStringArray, getStringField, getNumberField, getBooleanField, getRecordField, errorMessage, hasItems } from "../src/guards";

describe("isRecord", () => {
  it("returns true for plain object", () => expect(isRecord({})).toBe(true));
  it("returns true for non-null object", () => expect(isRecord({ a: 1 })).toBe(true));
  it("returns false for null", () => expect(isRecord(null)).toBe(false));
  it("returns false for array", () => expect(isRecord([1, 2])).toBe(false));
  it("returns false for primitive", () => expect(isRecord("str")).toBe(false));
  it("returns false for undefined", () => expect(isRecord(undefined)).toBe(false));
});

describe("isString", () => {
  it("returns true for string", () => expect(isString("hello")).toBe(true));
  it("returns false for number", () => expect(isString(42)).toBe(false));
  it("returns false for null", () => expect(isString(null)).toBe(false));
});

describe("isNumber", () => {
  it("returns true for number", () => expect(isNumber(42)).toBe(true));
  it("returns true for zero", () => expect(isNumber(0)).toBe(true));
  it("returns false for NaN", () => expect(isNumber(NaN)).toBe(false));
  it("returns false for string", () => expect(isNumber("42")).toBe(false));
});

describe("isBoolean", () => {
  it("returns true for true", () => expect(isBoolean(true)).toBe(true));
  it("returns true for false", () => expect(isBoolean(false)).toBe(true));
  it("returns false for 0", () => expect(isBoolean(0)).toBe(false));
});

describe("isStringArray", () => {
  it("returns true for string array", () => expect(isStringArray(["a", "b"])).toBe(true));
  it("returns false for number array", () => expect(isStringArray([1, 2])).toBe(false));
  it("returns false for mixed", () => expect(isStringArray(["a", 1])).toBe(false));
  it("returns false for non-array", () => expect(isStringArray("str")).toBe(false));
});

describe("getStringField", () => {
  it("extracts string field", () => expect(getStringField({ name: "test" }, "name")).toBe("test"));
  it("returns undefined for missing key", () => expect(getStringField({ name: "test" }, "age")).toBeUndefined());
  it("returns undefined for non-string field", () => expect(getStringField({ name: 42 }, "name")).toBeUndefined());
  it("returns undefined for non-record", () => expect(getStringField(null, "name")).toBeUndefined());
});

describe("getNumberField", () => {
  it("extracts number field", () => expect(getNumberField({ count: 10 }, "count")).toBe(10));
  it("returns undefined for non-number field", () => expect(getNumberField({ count: "10" }, "count")).toBeUndefined());
  it("returns undefined for non-record", () => expect(getNumberField(null, "count")).toBeUndefined());
});

describe("getBooleanField", () => {
  it("extracts boolean field", () => expect(getBooleanField({ flag: true }, "flag")).toBe(true));
  it("returns undefined for non-boolean", () => expect(getBooleanField({ flag: 1 }, "flag")).toBeUndefined());
  it("returns undefined for non-record", () => expect(getBooleanField(null, "flag")).toBeUndefined());
});

describe("getRecordField", () => {
  it("extracts record field", () => expect(getRecordField({ obj: { a: 1 } }, "obj")).toEqual({ a: 1 }));
  it("returns undefined for non-record field", () => expect(getRecordField({ obj: "str" }, "obj")).toBeUndefined());
  it("returns undefined for non-record input", () => expect(getRecordField(null, "obj")).toBeUndefined());
});

describe("errorMessage", () => {
  it("returns message from Error", () => expect(errorMessage(new Error("fail"))).toBe("fail"));
  it("returns stringified for non-Error", () => expect(errorMessage("oops")).toBe("oops"));
  it("returns stringified for number", () => expect(errorMessage(42)).toBe("42"));
});

describe("hasItems", () => {
  it("returns true for non-empty array", () => expect(hasItems([1])).toBe(true));
  it("returns false for empty array", () => expect(hasItems([])).toBe(false));
});
