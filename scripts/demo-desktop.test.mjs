import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("demo launcher passes the explicit mock transport to Electron", () => {
  const launcher = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
    .scripts["demo:desktop"];
  const desktop = JSON.parse(
    readFileSync(join(root, "desktop/package.json"), "utf8"),
  );
  const fixture = mkdtempSync(join(root, ".demo-launcher-test-"));
  try {
    mkdirSync(join(fixture, "scripts"));
    mkdirSync(join(fixture, "desktop/node_modules/.bin"), { recursive: true });
    writeFileSync(
      join(fixture, "package.json"),
      JSON.stringify({
        name: "demo-launcher-test",
        private: true,
        packageManager: desktop.packageManager,
      }),
    );
    writeFileSync(
      join(fixture, "desktop/package.json"),
      JSON.stringify({
        name: "demo-desktop-test",
        private: true,
        packageManager: desktop.packageManager,
        scripts: { dev: desktop.scripts.dev },
      }),
    );
    // Avoid starting the real dependency setup or desktop window during this test.
    writeFileSync(join(fixture, "scripts/start-atempo.mjs"), "");
    const electronVite = join(
      fixture,
      "desktop/node_modules/.bin/electron-vite",
    );
    writeFileSync(electronVite, '#!/bin/sh\nprintf "<%s>\\n" "$@"\n');
    chmodSync(electronVite, 0o755);
    const output = execFileSync("sh", ["-c", launcher], {
      cwd: fixture,
      encoding: "utf8",
    });
    assert.match(output, /<dev>\n<-->\n<--api-transport=mock>/);
    const withFixture = execFileSync(
      "sh",
      ["-c", `${launcher} -- --api-fixture=empty`],
      {
        cwd: fixture,
        encoding: "utf8",
      },
    );
    assert.match(
      withFixture,
      /<--api-transport=mock>\n<-->\n<--api-fixture=empty>/,
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
