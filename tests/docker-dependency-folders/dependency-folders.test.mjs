import './isolation-regression.test.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

function heredocDelimiters(instruction) {
  const command = instruction.match(/^(?:ONBUILD\s+)?(?:RUN|COPY|ADD)\s+(.+)$/i)?.[1];
  if (!command || command.startsWith('[')) return [];

  // Conserva las comillas de cada palabra para distinguir un heredoc de texto citado.
  const words = command.match(/(?:[^\s"'\\]|"(?:[^"\\]|\\.)*"|'[^']*'|\\.)+/g) ?? [];
  const delimiters = [];
  for (const word of words) {
    const marker = word.match(/^\d*<<(-?)([^<]+)$/);
    if (!marker) continue;
    const name = marker[2].replace(/\\(.)|'([^']*)'|"([^"]*)"/g, (_, escaped, single, double) =>
      escaped ?? single ?? double,
    );
    delimiters.push({ name, stripTabs: marker[1] === '-' });
  }
  return delimiters;
}

function dockerfileInstructions(text) {
  const directives = text.match(/^(?:[ \t]*#[ \t]*(?:syntax|escape|check)\s*=[^\r\n]*\r?\n)*/i)[0];
  const escape = directives.match(/^[ \t]*#[ \t]*escape\s*=\s*([\\\x60])[ \t]*$/im)?.[1] ?? '\\';
  const instructions = [];
  let logicalLine = '';
  let delimiters = [];
  for (const line of text.split(/\r?\n/)) {
    if (delimiters.length) {
      instructions.at(-1).heredoc.push(line);
      const { name, stripTabs } = delimiters[0];
      if ((stripTabs ? line.replace(/^\t+/, '') : line) === name) delimiters.shift();
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const part = line.trimEnd();
    if (part.endsWith(escape) && !part.endsWith(escape.repeat(2))) {
      logicalLine += part.slice(0, -1);
      continue;
    }

    const instruction = (logicalLine + part).trimStart();
    logicalLine = '';
    instructions.push({ instruction, heredoc: [] });
    delimiters = heredocDelimiters(instruction);
  }
  assert.equal(delimiters.length, 0, 'El Dockerfile deja un heredoc sin cerrar.');
  assert.equal(logicalLine, '', 'El Dockerfile deja una instrucción sin terminar.');
  return instructions;
}

function dockerfileStages() {
  const stages = [];
  for (const entry of dockerfileInstructions(readFileSync(DOCKERFILE_PATH, 'utf8'))) {
    const from = entry.instruction.match(/^FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?$/i);
    if (from) stages.push({ image: from[1], name: from[2]?.toLowerCase(), instructions: [] });
    stages.at(-1)?.instructions.push(entry);
  }
  return stages;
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
  const entrypoint = codeLines(readFileSync(ENTRYPOINT_PATH, 'utf8')).join('\n');
  const baseStages = dockerfileStages().filter(({ name }) => name === 'base');
  assert.equal(baseStages.length, 1, 'El Dockerfile debe tener una única etapa base de desarrollo.');
  const instructions = baseStages[0].instructions;
  const base = instructions.map(({ instruction }) => instruction).join('\n');
  const baseWithHeredocs = instructions.flatMap(({ instruction, heredoc }) => [instruction, ...heredoc]).join('\n');

  assert.ok(
    base.includes(`COPY docker/dependency-folders.txt ${LIST_IN_IMAGE}`),
    'El Dockerfile no copia la lista a la ruta de la imagen.',
  );
  assert.match(base, /xargs mkdir -p \/var\/lib\/atempo < \/usr\/local\/share\/atempo\/dependency-folders\.txt/);
  assert.ok(entrypoint.includes(`dependency_folders=${LIST_IN_IMAGE}`), 'El entrypoint no lee la lista de la imagen.');
  assert.match(entrypoint, /done < "\$dependency_folders"/);

  for (const [name, code] of [
    ['Dockerfile base', baseWithHeredocs],
    ['entrypoint', entrypoint],
  ]) {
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
  const stages = dockerfileStages();

  assert.equal(config.build.target, 'devcontainer');
  assert.equal(config.overrideCommand, false);
  const devcontainer = stages.find(({ name }) => name === 'devcontainer');
  assert.equal(devcontainer?.image, 'base', 'La etapa devcontainer no hereda de base.');
  assert.ok(
    devcontainer.instructions.some(({ instruction }) => /^CMD\s+\["sleep", "infinity"\]$/i.test(instruction)),
    'La etapa devcontainer no define CMD.',
  );
  const base = stages.find(({ name }) => name === 'base');
  assert.ok(base, 'El Dockerfile no tiene la etapa base.');
  assert.ok(
    !base.instructions.some(({ instruction }) => /^CMD\s/i.test(instruction)),
    'La etapa base define CMD y dejaría en marcha los servicios sin command.',
  );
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

// Ejecuta el entrypoint con id, stat, chown, chmod y setpriv simulados; la lista apunta a una carpeta temporal.
function runEntrypoint({ owner }) {
  const dir = mkdtempSync(join(tmpdir(), 'entrypoint-'));
  try {
    const bin = join(dir, 'bin');
    const folder = join(dir, 'volume');
    const list = join(dir, 'dependency-folders.txt');
    const log = join(dir, 'calls.log');
    const fakes = {
      id: '#!/bin/sh\necho 0\n',
      stat: '#!/bin/sh\necho "$FAKE_OWNER"\n',
      chown: '#!/bin/sh\necho "chown $*" >> "$LOG"\n',
      chmod: '#!/bin/sh\necho "chmod $*" >> "$LOG"\n',
      setpriv: '#!/bin/sh\necho "setpriv $*" >> "$LOG"\necho "env HOME=$HOME USER=$USER LOGNAME=$LOGNAME" >> "$LOG"\n',
    };
    mkdirSync(bin);
    mkdirSync(folder);
    writeFileSync(list, `${folder}\n`);
    for (const [name, body] of Object.entries(fakes)) {
      writeFileSync(join(bin, name), body);
      chmodSync(join(bin, name), 0o755);
    }
    const script = join(dir, 'entrypoint.sh');
    const source = readFileSync(ENTRYPOINT_PATH, 'utf8').replace(
      `dependency_folders=${LIST_IN_IMAGE}`,
      `dependency_folders=${list}`,
    );
    writeFileSync(script, source);
    const result = spawnSync('sh', [script, 'echo', 'hola'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_OWNER: owner, LOG: log },
    });
    const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((line) => line !== '') : [];
    return { result, calls, folder };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('el entrypoint comprueba el dueño con stat -c %U antes del chown -R', () => {
  const entrypoint = codeLines(readFileSync(ENTRYPOINT_PATH, 'utf8')).join('\n');
  const check = entrypoint.indexOf('stat -c %U');
  const change = entrypoint.indexOf('chown -R node:node');

  assert.ok(check >= 0, 'El entrypoint no comprueba el dueño con stat -c %U.');
  assert.ok(change > check, 'El chown -R no va después de la comprobación del dueño.');
});

test('una carpeta ya de node no se recorre con chown -R y el comando corre como node', () => {
  const { result, calls, folder } = runEntrypoint({ owner: 'node' });

  assert.equal(result.status, 0, `El entrypoint falla: ${result.stderr}`);
  assert.ok(
    !calls.some((call) => call.startsWith('chown') && call.includes(folder)),
    `El entrypoint recorre una carpeta ya de node: ${calls.join(' | ')}`,
  );
  assert.ok(
    calls.includes('env HOME=/home/node USER=node LOGNAME=node'),
    `El comando no corre con HOME, USER y LOGNAME de node: ${calls.join(' | ')}`,
  );
  assert.ok(
    calls.some((call) => call.startsWith('setpriv ') && call.includes('--reuid=node --regid=node') && call.endsWith('-- echo hola')),
    `El comando no se lanza como node: ${calls.join(' | ')}`,
  );
});

test('una carpeta de root se pasa a node con chown -R y el comando corre como node', () => {
  const { result, calls, folder } = runEntrypoint({ owner: 'root' });

  assert.equal(result.status, 0, `El entrypoint falla: ${result.stderr}`);
  assert.ok(
    calls.includes(`chown -R node:node ${folder}`),
    `El entrypoint no pasa a node la carpeta de root: ${calls.join(' | ')}`,
  );
  assert.ok(
    calls.includes('env HOME=/home/node USER=node LOGNAME=node'),
    `El comando no corre con HOME, USER y LOGNAME de node: ${calls.join(' | ')}`,
  );
});
