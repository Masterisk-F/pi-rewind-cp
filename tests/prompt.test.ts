import { describe, it, expect } from "bun:test";
import { isTextContent, isUserMessageEntry, isEntryWithId, findFirstUserEntry, findLastUserEntry, extractPrompt, extractFirstUserPrompt } from "../src/utils/prompt";

describe("isTextContent", () => {
  it("passes for text block", () => expect(isTextContent({ type: "text", text: "hi" })).toBe(true));
  it("fails for non-text type", () => expect(isTextContent({ type: "image", text: "hi" })).toBe(false));
  it("fails for non-string text", () => expect(isTextContent({ type: "text", text: 42 })).toBe(false));
  it("fails for null", () => expect(isTextContent(null)).toBe(false));
});

describe("isUserMessageEntry", () => {
  it("passes for user message", () => {
    expect(isUserMessageEntry({ id: "1", type: "message", message: { role: "user", content: "hi" } })).toBe(true);
  });
  it("fails for assistant", () => {
    expect(isUserMessageEntry({ id: "1", type: "message", message: { role: "assistant", content: "hi" } })).toBe(false);
  });
  it("fails for no id", () => {
    expect(isUserMessageEntry({ type: "message", message: { role: "user", content: "hi" } })).toBe(false);
  });
});

describe("isEntryWithId", () => {
  it("passes with string id", () => expect(isEntryWithId({ id: "x" })).toBe(true));
  it("passes with parentId null", () => expect(isEntryWithId({ id: "x", parentId: null })).toBe(true));
  it("fails without id", () => expect(isEntryWithId({})).toBe(false));
  it("fails with number id", () => expect(isEntryWithId({ id: 42 })).toBe(false));
});

describe("extractPrompt", () => {
  it("extracts string content", () => {
    expect(extractPrompt({ message: { content: "hello" } })).toBe("hello");
  });
  it("extracts from array blocks", () => {
    expect(extractPrompt({ message: { content: [{ type: "text", text: "hello " }, { type: "text", text: "world" }] } })).toBe("hello world");
  });
  it("returns fallback", () => {
    expect(extractPrompt({} as any)).toBe("[message]");
  });
});

describe("findFirstUserEntry / findLastUserEntry", () => {
  const entries = [
    { id: "1", type: "message", message: { role: "user", content: "first" } },
    { id: "2", type: "message", message: { role: "assistant", content: "resp" } },
    { id: "3", type: "message", message: { role: "user", content: "second" } },
  ];
  it("findFirstUserEntry", () => {
    const e = findFirstUserEntry(entries);
    expect(e).toBeDefined();
    expect(isUserMessageEntry(e) && (e as any).message.content).toBe("first");
  });
  it("findLastUserEntry", () => {
    const e = findLastUserEntry(entries);
    expect(e).toBeDefined();
    expect(isUserMessageEntry(e) && (e as any).message.content).toBe("second");
  });
});

describe("extractFirstUserPrompt", () => {
  it("extracts first user prompt", () => {
    expect(extractFirstUserPrompt([
      { id: "1", type: "message", message: { role: "user", content: "hi" } },
    ])).toBe("hi");
  });
  it("returns undefined for empty", () => {
    expect(extractFirstUserPrompt([])).toBeUndefined();
  });
});
