import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureUploadDir, readInbound, uploadRoot } from "../lib/agent/read";

const previousUploadDir = process.env.UPLOAD_DIR;
const previousSieKey = process.env.SIE_API_KEY;
const temps: string[] = [];

afterEach(async () => {
  if (previousUploadDir === undefined) delete process.env.UPLOAD_DIR;
  else process.env.UPLOAD_DIR = previousUploadDir;
  if (previousSieKey === undefined) delete process.env.SIE_API_KEY;
  else process.env.SIE_API_KEY = previousSieKey;
  while (temps.length) {
    const dir = temps.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function tempUploadRoot(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "bk-uploads-"));
  temps.push(dir);
  process.env.UPLOAD_DIR = dir;
  return dir;
}

describe("upload disk helpers", () => {
  it("defaults uploadRoot to the Render mount path", () => {
    delete process.env.UPLOAD_DIR;
    expect(uploadRoot()).toBe("/var/data/uploads");
  });

  it("honours UPLOAD_DIR when set", async () => {
    const dir = await tempUploadRoot();
    expect(uploadRoot()).toBe(dir);
  });

  it("creates voice/image dirs and proves the mount is writable", async () => {
    const dir = await tempUploadRoot();
    const probe = await ensureUploadDir();
    expect(probe).toEqual({ ok: true, root: dir });
    await expect(stat(path.join(dir, "voice"))).resolves.toMatchObject({ mode: expect.any(Number) });
    await expect(stat(path.join(dir, "image"))).resolves.toMatchObject({ mode: expect.any(Number) });
  });

  it("saves image uploads under UPLOAD_DIR before SIE runs", async () => {
    const dir = await tempUploadRoot();
    delete process.env.SIE_API_KEY;
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // OCR refuses without a key after the file is on disk.
    await expect(
      readInbound({
        image: { bytes, filename: "label.png", mime: "image/png" },
      }),
    ).rejects.toMatchObject({ name: "SieConfigError" });

    const saved = path.join(dir, "image", "label.png");
    const info = await stat(saved);
    expect(info.isFile()).toBe(true);
    expect(await readFile(saved)).toEqual(bytes);
  });

  it("reports failure when UPLOAD_DIR cannot be created", async () => {
    const blocker = await mkdtemp(path.join(os.tmpdir(), "bk-block-"));
    temps.push(blocker);
    // Point UPLOAD_DIR under a regular file so mkdir(recursive) fails immediately.
    const filePath = path.join(blocker, "not-a-directory");
    await writeFile(filePath, "x");
    process.env.UPLOAD_DIR = path.join(filePath, "uploads");
    const probe = await ensureUploadDir();
    expect(probe.ok).toBe(false);
    expect(probe.error).toBeTruthy();
  });
});
