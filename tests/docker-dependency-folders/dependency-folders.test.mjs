import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
const LIST_PATH = new URL('docker/dependency-folders.txt', ROOT);
const DOCKERFILE_PATH = new URL('Dockerfile', ROOT);
const ENTRYPOINT_PATH = new URL('docker/entrypoint.sh', ROOT);
const DEVCONTAINER_PATH = new URL('.devcontainer/devcontainer.json', ROOT);
const DOCKERIGNORE_PATH = new URL('.dockerignore', ROOT);
const GITATTRIBUTES_PATH = new URL('.gitattributes', ROOT);
const RUN_SETUP_PATH = new URL('.githooks/run-setup.sh', ROOT);
const LIST_IN_IMAGE = '/usr/local/share/atempo/dependency-folders.txt';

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
  const config = JSON.parse(codeLines(readFileSync(DEVCONTAINER_PATH, 'utf8')).join('\n'));
  return config.mounts.map((mount) => {
    const target = mount.match(/target=([^,]+)/)?.[1];
    assert.ok(target, `Montaje sin target: ${mount}`);
    return target;
  });
}

test('la lista tiene rutas absolutas, sin repetir, con LF y sin líneas vacías', () => {
  const text = readList();
  const entries = listEntries();

  assert.ok(entries.length > 0, 'La lista está vacía.');
  assert.ok(text.endsWith('\n'), 'La lista no acaba en salto de línea: run loop de sh pierde la última línea.');
  assert.ok(!text.includes('\r'), 'La lista tiene finales CRLF.');
  for (const entry of entries) {
    assert.ok(entry.startsWith('/'), `La ruta no es absoluta: ${entry}`);
    assert.equal(entry, entry.trim(), `La ruta tiene espacios: ${entry}`);
    assert.ok(!entry.startsWith('#'), `La lista tiene un comentario: ${entry}`);
  }
  assert.equal(new Set(entries).size, entries.length, 'La lista repite alguna ruta.');
});

test('::setup monta todas las carpetas de la lista', () => {
  const entries = listEntries();
  const setupTargets = namedVolumeTargets(composeConfig().services.setup);

  for (const entry of entries) {
    assert.ok(setupTargets.includes(entry), `setup no monta ${entry}`);
  }
});

test('::ningun servicio monta dependencias fuera de la lista', () => {
  const entries = new Set(listEntries());
  const { services } = composeConfig();

  for (const [name, service] of Object.entries(services)) {
    for (const target of dependencyTargets(service)) {
      assert.ok(entries.has(target), `El servicio ${name} monta ${target}, que no está en la lista.`);
    }
  }
});

test('::el Dev Container monta las carpetas de la lista', () => {
  const entries = listEntries();
  const mounts = devcontainerTargets();

  assert.equal(new Set(mounts).size, mounts.length, 'El Dev Container repite un destino.');
  assert.deepEqual([...mounts].sort(), [...entries].sort(), 'Los montajes del Dev Container no son la lista.');
});

test('::Dockerfile y entrypoint preparan las carpetas desde la lista', () => {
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

test('::el Dev Container usa una etapa con comando', () => {
  const config = JSON.parse(codeLines(readFileSync(DEVCONTAINER_PATH, 'utf8')).join('\n'));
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
