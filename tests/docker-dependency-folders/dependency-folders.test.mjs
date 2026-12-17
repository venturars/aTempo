import './isolation-regression.test.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';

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
const DEVCONTAINER_STAGE = 'devcontainer';
const DESKTOP_GUI_STAGE = 'desktop-gui';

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

// Un # sin comillas solo empieza un comentario al principio de una palabra del shell.
function withoutShellComments(text) {
  let code = '';
  let quote = '';
  let atWordStart = true;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '\\' && quote !== "'" && index + 1 < text.length) {
      const escaped = text[index + 1];
      index += 1;
      if (escaped === '\n') continue;
      code += character + escaped;
      atWordStart = false;
      continue;
    }
    if (!quote && atWordStart && character === '#') {
      const end = text.indexOf('\n', index);
      if (end === -1) break;
      index = end - 1;
      continue;
    }

    code += character;
    if (quote) {
      if (character === quote) quote = '';
    } else if (character === '"' || character === "'") {
      quote = character;
      atWordStart = false;
    } else {
      atWordStart = /[ \t\n;&|()<>]/.test(character);
    }
  }
  return code;
}

function runCommand(instruction) {
  return instruction.match(/^RUN\s+(?:--\S+\s+)*(.+)$/i)?.[1];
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
      const { name, stripTabs } = delimiters[0];
      if ((stripTabs ? line.replace(/^\t+/, '') : line) === name) delimiters.shift();
      else instructions.at(-1).heredoc.push(line);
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
    const command = runCommand(instruction);
    const runArguments = command && jsonArguments(command);
    const code = command && !runArguments
      ? `${instruction.slice(0, -command.length)}${withoutShellComments(command)}`.trimEnd()
      : instruction;
    instructions.push({ instruction: code, heredoc: [], runArguments });
    delimiters = heredocDelimiters(code);
  }
  assert.equal(delimiters.length, 0, 'El Dockerfile deja un heredoc sin cerrar.');
  assert.equal(logicalLine, '', 'El Dockerfile deja una instrucción sin terminar.');
  for (const entry of instructions) {
    if (entry.heredoc.length && shellHeredoc(entry.instruction)) {
      const [{ stripTabs }] = heredocDelimiters(entry.instruction);
      const body = entry.heredoc.join('\n');
      entry.heredoc = withoutShellComments(stripTabs ? body.replace(/^\t+/gm, '') : body).split('\n');
    }
  }
  return instructions;
}

function dockerfileStages(dockerfile) {
  const stages = [];
  for (const entry of dockerfileInstructions(dockerfile)) {
    if (/^FROM\b/i.test(entry.instruction)) {
      const from = entry.instruction.match(/^FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?(?:\s+#.*)?$/i);
      assert.ok(from, `No se puede identificar la etapa del Dockerfile: ${entry.instruction}`);
      const image = from[1];
      const name = from[2]?.toLowerCase();
      stages.push({ image, name, instructions: [] });
    }
    stages.at(-1)?.instructions.push(entry);
  }
  return stages;
}

// Incluye el cuerpo cuando Docker o un shell lo ejecutan como script.
function shellHeredoc(instruction) {
  const command = runCommand(instruction) ?? '';
  const delimiter = String.raw`<<-?(?:'[^']+'|"[^"]+"|[^\s<]+)`;
  const shell = String.raw`(?:/(?:usr/)?bin/)?(?:sh|bash|dash|ash)(?:\s+-s)?`;
  return new RegExp(`^(?:${delimiter}(?:\\s+${shell})?|${shell}\\s+${delimiter})$`).test(command);
}

function parentStage(stages, stage) {
  const index = stages.indexOf(stage);
  return stages.findLast(({ name }, previous) => previous < index && name === stage.image.toLowerCase());
}

function inheritedStages(stages, target) {
  const first = stages.find(({ name }) => name === target);
  assert.ok(first, `No existe la etapa de desarrollo ${target}.`);

  const selected = [];
  for (let stage = first; stage; stage = parentStage(stages, stage)) selected.push(stage);
  return selected;
}

function unquote(word) {
  return word.replace(/\\(.)|'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (_, escaped, single, double) =>
    escaped ?? single ?? double.replace(/\\(.)/g, '$1'),
  );
}

function literalPath(word, workdir) {
  if (!word || /[$`*?\[\]{}]/.test(word) || word.startsWith('~')) return;
  const root = word.startsWith('/') ? '/' : workdir;
  if (root) return posix.resolve(root, word);
}

function rememberPath(paths, pathname, directory) {
  paths.set(pathname, directory || paths.get(pathname) === true);
  for (let parent = posix.dirname(pathname); !paths.has(parent); parent = posix.dirname(parent)) {
    paths.set(parent, true);
  }
}

function jsonArguments(text) {
  if (!text.startsWith('[')) return;
  try {
    const words = JSON.parse(text);
    if (words.every((word) => typeof word === 'string')) return words;
  } catch {
    // Docker también permite argumentos en forma shell que empiezan por '['.
  }
}

function copyArguments(instruction) {
  const copy = instruction.match(/^(COPY|ADD)\s+((?:--\S+\s+)*)(.+)$/i);
  if (!copy) return;
  const [, operation, options, operands] = copy;
  if (/(?:^|\s)--(?:exclude|parents)(?:=|\s)/.test(options)) return;
  const from = operation.toUpperCase() === 'COPY' ? options.match(/(?:^|\s)--from=(\S+)/)?.[1] : undefined;
  const words = jsonArguments(operands) ??
    (operands.match(/(?:[^\s"'\\]|"(?:[^"\\]|\\.)*"|'[^']*'|\\.)+/g) ?? []).map(unquote);
  return { from, sources: words.slice(0, -1), destination: words.at(-1) };
}

function runCommands({ instruction, heredoc, runArguments }) {
  const command = runCommand(instruction);
  if (!command) return [];
  if (runArguments?.length) return [runArguments.map((word) => JSON.stringify(word))];
  const text = shellHeredoc(instruction) ? heredoc.join('\n') : command;
  const tokens = text.match(/(?:[^\s"'\\;&|<>]|"(?:[^"\\]|\\.)*"|'[^']*'|\\.)+|>>?|<<-?|[\n;&|]/g) ?? [];
  const commands = [];
  let words = [];
  for (const token of tokens) {
    if (/^[\n;&|]$/.test(token)) {
      if (words.length) commands.push(words);
      words = [];
    } else {
      words.push(token);
    }
  }
  if (words.length) commands.push(words);
  return commands;
}

// Inventaría solo los operandos literales de operaciones de archivos sencillas.
function recordRunPaths(entry, paths, workdir) {
  const supportedOptions = new Map([
    ['mkdir', /^(?:-[pv]+|--parents|--verbose)$/],
    ['touch', /^-[am]+$/],
    ['rm', /^-[rfRv]+$/],
  ]);
  for (const [command, ...args] of runCommands(entry)) {
    const operation = posix.basename(unquote(command));
    const options = supportedOptions.get(operation);
    if (options) {
      const redirect = args.findIndex((word) => /^[<>]/.test(word));
      const operands = (redirect === -1 ? args : args.slice(0, redirect)).map(unquote);
      if (operands.every((word) => !word.startsWith('-') || word === '--' || options.test(word))) {
        for (const word of operands.filter((word) => !word.startsWith('-'))) {
          const pathname = literalPath(word, workdir);
          if (!pathname) continue;
          if (operation === 'rm') {
            for (const existing of paths.keys()) {
              if (existing === pathname || existing.startsWith(`${pathname}/`)) paths.delete(existing);
            }
          } else {
            rememberPath(paths, pathname, operation === 'mkdir');
          }
        }
      }
    }
    for (const [index, word] of args.entries()) {
      if (word !== '>' && word !== '>>') continue;
      const pathname = literalPath(unquote(args[index + 1] ?? ''), workdir);
      if (pathname) rememberPath(paths, pathname, false);
    }
  }
}

function recordCopyPaths(copy, state, sourceState) {
  const destination = literalPath(copy.destination, state.workdir);
  if (!destination) return;
  const destinationIsDirectory = copy.destination.endsWith('/') ||
    copy.sources.length > 1 || state.paths.get(destination) === true;
  for (const source of copy.sources) {
    const pathname = literalPath(source, '/');
    if (!pathname) continue;
    const sourceIsDirectory = sourceState?.paths.get(pathname) ?? source.endsWith('/');
    const target = destinationIsDirectory && !sourceIsDirectory
      ? posix.join(destination, posix.basename(pathname))
      : destination;
    rememberPath(state.paths, target, sourceIsDirectory);
    if (!sourceState) continue;
    state.copiedPaths.add(target);
    if (!sourceIsDirectory) continue;
    // Docker copia el contenido de un directorio bajo el destino.
    const prefix = pathname === '/' ? '/' : `${pathname}/`;
    for (const [child, directory] of sourceState.paths) {
      if (child === pathname || !child.startsWith(prefix)) continue;
      const copied = posix.join(target, child.slice(prefix.length));
      rememberPath(state.paths, copied, directory);
      state.copiedPaths.add(copied);
    }
  }
}

function developmentCopies(stages, developmentStages) {
  const cached = new Map();
  const visiting = new Set();
  function stageState(stage) {
    if (cached.has(stage)) return cached.get(stage);
    assert.ok(!visiting.has(stage), `El Dockerfile tiene un ciclo de copias en la etapa ${stage.name}.`);
    visiting.add(stage);

    const parent = parentStage(stages, stage);
    const inherited = parent && stageState(parent);
    const state = {
      paths: new Map(inherited?.paths),
      workdir: inherited ? inherited.workdir : '/',
      copiedPaths: new Set(),
    };
    for (const entry of stage.instructions) {
      const { instruction } = entry;
      const workdir = instruction.match(/^WORKDIR\s+(.+)$/i)?.[1];
      if (workdir) {
        state.workdir = literalPath(unquote(workdir), state.workdir);
        if (state.workdir) rememberPath(state.paths, state.workdir, true);
      } else {
        const copy = copyArguments(instruction);
        if (copy) {
          const from = copy.from && unquote(copy.from).toLowerCase();
          const source = /^\d+$/.test(from) ? stages[Number(from)] : stages.find(({ name }) => name && name === from);
          recordCopyPaths(copy, state, source && stageState(source));
        } else {
          recordRunPaths(entry, state.paths, state.workdir);
        }
      }
    }
    visiting.delete(stage);
    cached.set(stage, state);
    return state;
  }
  return [...developmentStages].map((stage) => [stage, stageState(stage).copiedPaths]);
}

function assertDevelopmentDependencies(dockerfile, entrypoint) {
  const stages = dockerfileStages(dockerfile);
  const bases = stages.filter(({ name }) => name === 'base');
  assert.equal(bases.length, 1, 'El Dockerfile debe tener una única etapa base de desarrollo.');
  const [base] = bases;
  const { instructions } = base;
  const baseHeaders = instructions.map(({ instruction }) => instruction).join('\n');
  const setupCommands = instructions.flatMap(({ instruction, heredoc }) =>
    heredoc.length && shellHeredoc(instruction) ? [instruction, ...codeLines(heredoc.join('\n'))] : [instruction],
  ).join('\n');
  const entrypointCode = codeLines(entrypoint).join('\n');

  assert.ok(
    baseHeaders.includes(`COPY docker/dependency-folders.txt ${LIST_IN_IMAGE}`),
    'La etapa base no copia la lista a la ruta de la imagen.',
  );
  assert.match(setupCommands, /xargs mkdir -p \/var\/lib\/atempo < \/usr\/local\/share\/atempo\/dependency-folders\.txt/);
  assert.ok(entrypointCode.includes(`dependency_folders=${LIST_IN_IMAGE}`), 'El entrypoint no lee la lista de la imagen.');
  assert.match(entrypointCode, /done < "\$dependency_folders"/);

  const desktopGuiStages = inheritedStages(stages, DESKTOP_GUI_STAGE);
  assert.ok(desktopGuiStages.includes(base), `La etapa ${DESKTOP_GUI_STAGE} no hereda de base.`);
  const developmentStages = new Set([base, ...inheritedStages(stages, DEVCONTAINER_STAGE), ...desktopGuiStages]);
  const developmentCode = [...developmentStages].map(({ name, instructions }) => [
    `Dockerfile ${name}`,
    instructions.flatMap(({ instruction, heredoc }) => [instruction, ...heredoc]).join('\n'),
  ]);
  for (const [name, code] of [...developmentCode, ['entrypoint', entrypointCode]]) {
    assert.doesNotMatch(code, /node_modules/, `${name} nombra una carpeta node_modules.`);
    assert.doesNotMatch(code, /\.venv/, `${name} nombra el venv.`);
  }
  for (const [stage, paths] of developmentCopies(stages, developmentStages)) {
    for (const pathname of paths) {
      assert.doesNotMatch(pathname, /\/(?:node_modules|\.venv)(?:\/|$)/, `Dockerfile ${stage.name} copia ${pathname}.`);
    }
  }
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

test('setup y los arranques de escritorio y Storybook comparten el estado de instalación', () => {
  const { services } = composeConfig();
  const setup = services.setup;
  const stateRoot = setup.environment.ATEMPO_INSTALL_STATE_DIR;
  const setupScript = readFileSync(new URL('docker/setup.sh', ROOT), 'utf8');
  assert.ok(stateRoot.startsWith('/pnpm-store/'));
  assert.equal(services['desktop-gui'].build.target, DESKTOP_GUI_STAGE);

  for (const [serviceName, consumer, dependencyPath] of [
    ['desktop-gui', 'desktop', '/work/desktop/node_modules'],
    ['storybook', 'storybook', '/work/docs/storybook/node_modules'],
  ]) {
    const service = services[serviceName];
    assert.equal(service.environment.ATEMPO_INSTALL_STATE_DIR, stateRoot);
    for (const target of ['/pnpm-store', dependencyPath]) {
      const setupVolume = setup.volumes.find((volume) => volume.target === target);
      const launchVolume = service.volumes.find((volume) => volume.target === target);
      assert.equal(launchVolume.source, setupVolume.source);
    }
    assert.ok(service.command.join(' ').includes(`--prepare-dependencies ${consumer}`));
    assert.ok(setupScript.includes(`--prepare-dependencies ${consumer} --full-install`));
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
  assertDevelopmentDependencies(readFileSync(DOCKERFILE_PATH, 'utf8'), readFileSync(ENTRYPOINT_PATH, 'utf8'));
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
  const stages = dockerfileStages(readFileSync(DOCKERFILE_PATH, 'utf8'));

  assert.equal(config.build.target, DEVCONTAINER_STAGE);
  assert.equal(config.overrideCommand, false);
  const devcontainer = stages.find(({ name }) => name === DEVCONTAINER_STAGE);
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

// Ejecuta el entrypoint con un volumen simulado y otra carpeta presente en el checkout.
function runEntrypoint({ owner }) {
  const dir = mkdtempSync(join(tmpdir(), 'entrypoint-'));
  try {
    const bin = join(dir, 'bin');
    const folder = join(dir, 'volume');
    const checkoutFolder = join(dir, 'checkout-folder');
    const list = join(dir, 'dependency-folders.txt');
    const log = join(dir, 'calls.log');
    const fakes = {
      id: '#!/bin/sh\necho 0\n',
      mountpoint: '#!/bin/sh\ntest "$2" = "$MOUNTED_FOLDER"\n',
      stat: '#!/bin/sh\necho "$FAKE_OWNER"\n',
      chown: '#!/bin/sh\necho "chown $*" >> "$LOG"\n',
      chmod: '#!/bin/sh\necho "chmod $*" >> "$LOG"\n',
      setpriv: '#!/bin/sh\necho "setpriv $*" >> "$LOG"\necho "env HOME=$HOME USER=$USER LOGNAME=$LOGNAME" >> "$LOG"\n',
    };
    mkdirSync(bin);
    mkdirSync(folder);
    mkdirSync(checkoutFolder);
    writeFileSync(list, `${folder}\n${checkoutFolder}\n`);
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
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_OWNER: owner, MOUNTED_FOLDER: folder, LOG: log },
    });
    const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((line) => line !== '') : [];
    return { result, calls, folder, checkoutFolder };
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

test('el entrypoint solo cambia permisos de las dependencias montadas', () => {
  const { result, calls, folder, checkoutFolder } = runEntrypoint({ owner: 'root' });

  assert.equal(result.status, 0, `El entrypoint falla: ${result.stderr}`);
  assert.ok(calls.includes(`chmod 755 ${folder}`));
  assert.ok(calls.every((call) => !call.includes(checkoutFolder)));
});
