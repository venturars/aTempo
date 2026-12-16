import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  access,
  mkdir,
  mkdtemp,
  realpath,
  readdir,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const base = join(root, ".integration-tmp");
const project = `reservation-r5-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
const compose = [
  "compose",
  "-p",
  project,
  "-f",
  "docker-compose.reservation-test.yml",
];
for (const name of [
  "ATEMPO_RESERVATION_NETWORK",
  "ATEMPO_RESERVATION_PG_DEPS",
  "ATEMPO_RESERVATION_SDK_DEPS",
]) {
  if (!process.env[name]) throw new Error(`Missing ${name}`);
}
const previouslyExisted = await access(base).then(
  () => true,
  () => false,
);
await mkdir(base, { recursive: true });
const resolvedRoot = await realpath(root);
const resolvedBase = await realpath(base);
if (!resolvedBase.startsWith(`${resolvedRoot}/`))
  throw new Error(
    "Integration temporary directory must be inside the checkout",
  );
const directory = await mkdtemp(join(base, "restart-"));
const env = {
  ...process.env,
  ATEMPO_RESERVATION_RESTART_PATH: `/work/${relative(root, directory)}`,
};
const options = { cwd: root, env, maxBuffer: 1024 * 1024 };
const docker = async (...args) =>
  (await exec("docker", args, options)).stdout.trim();
let created = false;
let outcome = 1;
try {
  const network = process.env.ATEMPO_RESERVATION_NETWORK;
  if (["bridge", "host", "none"].includes(network))
    throw new Error(
      "Integration tests require a dedicated empty Docker network",
    );
  const attached = await docker(
    "network",
    "inspect",
    "--format",
    "{{len .Containers}}",
    network,
  );
  if (attached !== "0")
    throw new Error(
      "Integration tests require a dedicated empty Docker network",
    );
  const containers = await docker(
    "ps",
    "-aq",
    "--filter",
    `label=com.docker.compose.project=${project}`,
  );
  const volumes = await docker(
    "volume",
    "ls",
    "-q",
    "--filter",
    `label=com.docker.compose.project=${project}`,
  );
  if (containers || volumes)
    throw new Error(`Test project already exists: ${project}`);
  created = true;
  console.log(`Starting disposable integration project ${project}`);
  await docker(
    ...compose,
    "up",
    "-d",
    "--wait",
    "it-postgres",
    "it-pg-api",
    "it-sqlite",
  );
  const child = spawn(
    "docker",
    [
      ...compose,
      "run",
      "--rm",
      "--no-deps",
      "it-sdk",
      "pnpm",
      "test",
      "--runInBand",
      "reservation-persistence.integration.spec.ts",
    ],
    { cwd: root, env, stdio: "inherit" },
  );
  let pending = Promise.resolve();
  const processed = new Set();
  const timer = setInterval(() => {
    pending = pending
      .then(async () => {
        for (const name of await readdir(directory)) {
          if (!name.endsWith(".request") || processed.has(name)) continue;
          processed.add(name);
          const prefix = join(directory, basename(name, ".request"));
          let result;
          try {
            const beforeId = await docker(...compose, "ps", "-q", "it-sqlite");
            const inspect = async (id) =>
              JSON.parse(await docker("inspect", id))[0];
            const before = await inspect(beforeId);
            const volume = (container) =>
              container.Mounts.find(
                (mount) => mount.Destination === "/var/lib/atempo",
              )?.Name;
            await docker(...compose, "restart", "it-sqlite");
            await docker(...compose, "up", "-d", "--wait", "it-sqlite");
            const afterId = await docker(...compose, "ps", "-q", "it-sqlite");
            const after = await inspect(afterId);
            result = {
              sameContainer: beforeId === afterId,
              sameVolume: !!volume(before) && volume(before) === volume(after),
              restarted: before.State.StartedAt !== after.State.StartedAt,
            };
            console.log(
              `SQLite restart: same container=${result.sameContainer}, same volume=${result.sameVolume}, restarted=${result.restarted}`,
            );
          } catch (error) {
            result = {
              error: error instanceof Error ? error.message : String(error),
            };
          }
          await writeFile(`${prefix}.done`, JSON.stringify(result));
        }
      })
      .catch((error) => {
        console.error(error);
        child.kill();
      });
  }, 100);
  outcome = await new Promise((resolveExit, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolveExit(code ?? 1));
  }).finally(() => clearInterval(timer));
  await pending;
} finally {
  if (created) {
    try {
      await docker(...compose, "down", "--volumes", "--remove-orphans");
    } catch (error) {
      console.error("Failed to remove isolated integration resources:", error);
      outcome = 1;
    }
  }
  await rm(directory, { recursive: true, force: true });
  if (!previouslyExisted) await rmdir(base).catch(() => {});
}
process.exitCode = outcome;
