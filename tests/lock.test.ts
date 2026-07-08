import { describe, it, expect, afterEach } from "bun:test";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { acquire, withDirLock } from "../src/lock";

const TEST_DIR = path.join(os.tmpdir(), "pi-rewind-cow-lock-test");

async function clean() {
  await rm(TEST_DIR, { recursive: true, force: true });
  await mkdir(TEST_DIR, { recursive: true });
}

describe("acquire", () => {
  afterEach(async () => await clean());

  it("acquires a lock directory", async () => {
    await clean();
    await acquire(path.join(TEST_DIR, "lock"), 1000);
  });

  it("fails to acquire the same lock twice", async () => {
    await clean();
    const lockPath = path.join(TEST_DIR, "lock");
    await acquire(lockPath, 1000);
    try {
      await acquire(lockPath, 500);
      expect.unreachable("should have thrown");
    } catch (e: any) {
      expect(e.message).toContain("Timed out");
    }
  });
});

describe("withDirLock", () => {
  afterEach(async () => await clean());

  it("executes function under lock", async () => {
    await clean();
    const result = await withDirLock(TEST_DIR, async () => "done");
    expect(result).toBe("done");
  });

  it("serialises concurrent access", async () => {
    await clean();
    const order: number[] = [];
    const p1 = withDirLock(TEST_DIR, async () => {
      order.push(1);
      await new Promise((r) => setTimeout(r, 100));
      order.push(2);
    });
    const p2 = withDirLock(TEST_DIR, async () => {
      order.push(3);
    });
    await Promise.all([p1, p2]);
    expect(order).toEqual([1, 2, 3]);
  });

  it("releases lock after exception", async () => {
    await clean();
    try {
      await withDirLock(TEST_DIR, async () => {
        throw new Error("boom");
      });
    } catch {
      // expected
    }
    // should be able to acquire again
    await acquire(path.join(TEST_DIR, ".pi-rewind-cow-lock"), 1000);
  });
});
