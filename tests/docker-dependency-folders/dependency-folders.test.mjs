import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url);
const LIST_PATH = new URL('docker/dependency-folders.txt', ROOT);
const DOCKERFILE_PATH = new URL('Dockerfile', ROOT);
const ENTRYPOINT_PATH = new URL('docker/entrypoint.sh', ROOT);
const DEVCONTAINER_PATH = new URL('.devcontainer/devcontainer.json', ROOT);
const DOCKERIGNORE_PATH = new URL('.dockerignore', ROOT);
const GITATTRIBUTES_PATH = new URL('.gitattributes', ROOT);
const RUN_SETUP_PATH = new URL('.githooks/run-setup.sh', ROOT);
const WORKFLOW_PATH = new URL('.github/workflows/workstation-test.yml', ROOT);
const LIST_IN_IMAGE = '/usr/local/share/atempo/dependency-folders.txt';
const LIST_TEST_COMMAND = 'node --test tests/docker-dependency-folders/dependency-folders.test.mjs';
const FOLDER_CHECK_STEP = 'Verify Linux dependencies stay in Docker volumes';

// Volúmenes de dependencias: node_modules, el venv de api-sqlite y el store de pnpm.
const DEPENDENCY_TARGET = /(\/node_modules|\/\.venv|^\/pnpm-store)$/;

function readList() {
  return readFileSync(LIST_PATH, 'utf8');
}

function listEntries() {
  return readList().split('\n').filter((line) => line !== '');
}

function codeLines(text) {
  return text.split('\n').filter((line) => {
    const trimmed = line.trim();
    return trimmed !== '' && !trimmed.startsWith('#') && !trimmed.startsWith('//');
  });
}

function devcontainerConfig() {
  return JSON.parse(codeLines(readFileSync(DEVCONTAINER_PATH, 'utf8')).join('\n'));
}

function composeConfig() {
  const json = execFileSync(
    'docker',
    ['compose', '--profile', '*', 'config', '--no-interpolate', '--format', 'json'],
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return JSON.parse(json);
}

// Compose normaliza los volúmenes a objetos; los montajes de datos (rutas, no volúmenes con nombre) no cuentan.
function namedVolumeTargets(service) {
  return (service.volumes ?? [])
    .filter((volume) => volume.type === 'volume' && volume.source && !volume.source.startsWith('/'))
    .map((volume) => volume.target);
}

function dependencyTargets(service) {
  return namedVolumeTargets(service).filter((target) => DEPENDENCY_TARGET.test(target));
}

function devcontainerTargets() {
  return devcontainerConfig().mounts.map((mount) => {
    const target = mount.match(/target=([^,]+)/)?.[1];
    assert.ok(target, `Montaje sin target: ${mount}`);
    return target;
  });
}

// Cada paso del workflow empieza con «      - »; la lista de partes sale en orden.
function workflowSteps() {
  const text = readFileSync(WORKFLOW_PATH, 'utf8');
  return text.split(/^ {6}- /m).slice(1);
}

function stepName(step) {
  return step.split('\n')[0].replace(/^name: /, '');
}

// Devuelve el script de un paso: un run de una línea o el bloque «run: |». Sin run, devuelve «».
function stepRun(step) {
  const lines = step.split('\n');
  const start = lines.findIndex((line) => /^ {8}run:/.test(line));
  if (start < 0) {
    return '';
  }
  if (lines[start] !== '        run: |') {
    return lines[start].replace(/^ {8}run: /, '');
  }
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line !== '' && !line.startsWith(' '.repeat(10))) break;
    body.push(line.slice(10));
  }
  return body.join('\n');
}

// Ejecuta el script del paso de carpetas en un directorio vacío con la lista copiada en docker/.
function runFolderCheck(prepare, { withList = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dependency-folders-'));
  try {
    mkdirSync(join(dir, 'docker'));
    if (withList) {
      copyFileSync(LIST_PATH, join(dir, 'docker/dependency-folders.txt'));
    }
    prepare?.(dir);
    const step = workflowSteps().find((part) => stepName(part) === FOLDER_CHECK_STEP);
    assert.ok(step, `El workflow no tiene el paso «${FOLDER_CHECK_STEP}».`);
    const script = stepRun(step);
    assert.notEqual(script, '', `El paso «${FOLDER_CHECK_STEP}» no tiene script.`);
    return spawnSync('bash', ['-e', '-c', script], { cwd: dir, encoding: 'utf8' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function fillFolder(dir, folder) {
  mkdirSync(join(dir, folder), { recursive: true });
  writeFileSync(join(dir, folder, 'package.json'), '{}\n');
}

test('la lista tiene rutas absolutas, sin repetir, con LF y sin líneas vacías', () => {
  const text = readList();
  const entries = listEntries();

  assert.ok(entries.length > 0, 'La lista está vacía.');
  assert.ok(text.endsWith('\n'), 'La lista no acaba en salto de línea: sin él, el bucle de sh pierde la última ruta.');
  assert.ok(!text.includes('\r'), 'La lista tiene finales CRLF.');
  for (const entry of entries) {
    assert.ok(entry.startsWith('/'), `La ruta no es absoluta: ${entry}`);
    assert.equal(entry, entry.trim(), `La ruta tiene espacios: ${entry}`);
    assert.ok(!entry.startsWith('#'), `La lista tiene un comentario: ${entry}`);
  }
  assert.equal(new Set(entries).size, entries.length, 'La lista repite alguna ruta.');
});

test('setup monta todas las carpetas de la lista', () => {
  const entries = listEntries();
  const setupTargets = namedVolumeTargets(composeConfig().services.setup);

  for (const entry of entries) {
    assert.ok(setupTargets.includes(entry), `setup no monta ${entry}`);
  }
});

test('ningun servicio monta dependencias fuera de la lista', () => {
  const entries = new Set(listEntries());
  const { services } = composeConfig();

  for (const [name, service] of Object.entries(services)) {
    for (const target of dependencyTargets(service)) {
      assert.ok(entries.has(target), `El servicio ${name} monta ${target}, que no está en la lista.`);
    }
  }
});

test('el Dev Container monta las carpetas de la lista', () => {
  const entries = listEntries();
  const mounts = devcontainerTargets();

  assert.equal(new Set(mounts).size, mounts.length, 'El Dev Container repite un destino.');
  assert.deepEqual([...mounts].sort(), [...entries].sort(), 'Los montajes del Dev Container no son la lista.');
});

test('Dockerfile y entrypoint preparan las carpetas desde la lista', () => {
  const dockerfile = codeLines(readFileSync(DOCKERFILE_PATH, 'utf8')).join('\n');
  const entrypoint = codeLines(readFileSync(ENTRYPOINT_PATH, 'utf8')).join('\n');

  assert.ok(
    dockerfile.includes(`COPY docker/dependency-folders.txt ${LIST_IN_IMAGE}`),
    'El Dockerfile no copia la lista a la ruta de la imagen.',
  );
  assert.match(dockerfile, /xargs mkdir -p \/var\/lib\/atempo < \/usr\/local\/share\/atempo\/dependency-folders\.txt/);
  assert.ok(entrypoint.includes(`dependency_folders=${LIST_IN_IMAGE}`), 'El entrypoint no lee la lista de la imagen.');
  assert.match(entrypoint, /done < "\$dependency_folders"/);

  for (const [name, code] of [['Dockerfile', dockerfile], ['entrypoint', entrypoint]]) {
    assert.doesNotMatch(code, /node_modules/, `${name} nombra una carpeta node_modules.`);
    assert.doesNotMatch(code, /\.venv/, `${name} nombra el venv.`);
  }
});

test('la lista entra en la imagen, con LF, y lanza setup al cambiar', () => {
  const dockerignore = readFileSync(DOCKERIGNORE_PATH, 'utf8');
  const gitattributes = readFileSync(GITATTRIBUTES_PATH, 'utf8');
  const runSetup = readFileSync(RUN_SETUP_PATH, 'utf8');

  assert.ok(dockerignore.split('\n').includes('!docker/dependency-folders.txt'), '.dockerignore no deja entrar la lista.');
  assert.match(gitattributes, /^docker\/dependency-folders\.txt text eol=lf$/m, '.gitattributes no fija LF en la lista.');
  assert.ok(
    runSetup.split('\n').some((line) => line.includes('docker/dependency-folders.txt')),
    'run-setup.sh no vigila la lista.',
  );
});

test('el Dev Container usa una etapa con comando', () => {
  const config = devcontainerConfig();
  const dockerfile = readFileSync(DOCKERFILE_PATH, 'utf8');

  assert.equal(config.build.target, 'devcontainer');
  assert.equal(config.overrideCommand, false);
  assert.match(dockerfile, /^FROM base AS devcontainer$/m, 'El Dockerfile no tiene la etapa devcontainer.');
  const stage = dockerfile.split(/^FROM /m).find((part) => part.startsWith('base AS devcontainer'));
  assert.ok(stage, 'No se encuentra el bloque de la etapa devcontainer.');
  assert.match(stage, /^CMD \["sleep", "infinity"\]$/m, 'La etapa devcontainer no define CMD.');
  const baseStage = dockerfile.split(/^FROM /m).find((part) => part.startsWith('node:'));
  assert.doesNotMatch(baseStage, /^CMD /m, 'La etapa base define CMD y dejaría en marcha los servicios sin command.');
});

test('el Dev Container arranca con init', () => {
  assert.equal(devcontainerConfig().init, true, 'El Dev Container no tiene "init": true.');
});

test('la CI ejecuta el test de la lista', () => {
  const steps = workflowSteps();
  const index = steps.findIndex((step) => stepRun(step).trim() === LIST_TEST_COMMAND);
  const installIndex = steps.findIndex((step) => stepName(step) === 'Install from empty volumes');

  assert.ok(index >= 0, 'Ningún paso del workflow lanza el test de la lista.');
  assert.ok(installIndex > index, 'El test de la lista tiene que ir antes de la instalación.');
  assert.doesNotMatch(steps[index], /^ {8}(continue-on-error|if):/m, 'El paso del test de la lista puede saltarse.');
});

test('la comprobación de carpetas de la CI recorre la lista', () => {
  const inList = listEntries()
    .filter((entry) => entry.startsWith('/work/'))
    .map((entry) => entry.slice('/work/'.length));

  for (const folder of inList) {
    const result = runFolderCheck((dir) => fillFolder(dir, folder));
    assert.notEqual(result.status, 0, `La comprobación no falla con contenido en ${folder}.`);
    assert.match(result.stderr, new RegExp(`Host dependency found under ${folder}\\b`), `La comprobación no nombra ${folder}.`);
  }

  for (const folder of inList) {
    const result = runFolderCheck((dir) => mkdirSync(join(dir, folder), { recursive: true }));
    assert.equal(result.status, 0, `La comprobación falla con la carpeta vacía ${folder}: ${result.stderr}`);
  }
});

test('la comprobación de carpetas de la CI ignora /pnpm-store, que está fuera del checkout', () => {
  const result = runFolderCheck((dir) => fillFolder(dir, 'pnpm-store'));

  assert.equal(result.status, 0, `La comprobación falla por /pnpm-store: ${result.stderr}`);
});

test('la comprobación de carpetas de la CI falla si la lista no existe', () => {
  const result = runFolderCheck(undefined, { withList: false });

  assert.notEqual(result.status, 0, 'La comprobación pasa sin la lista.');
});
