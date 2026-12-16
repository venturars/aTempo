import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url);
const checkName = 'Dockerfile y entrypoint preparan las carpetas desde la lista';
const baseDeclaration = 'FROM node:24 AS base';
const setupCommand = 'xargs mkdir -p /var/lib/atempo < /usr/local/share/atempo/dependency-folders.txt';
const dockerfile = `${baseDeclaration}
COPY docker/dependency-folders.txt /usr/local/share/atempo/dependency-folders.txt
RUN ${setupCommand}
FROM base AS devcontainer
CMD ["sleep", "infinity"]
FROM base AS desktop-gui
`;
const dockerfileWithBuildOutput = dockerfile.replace('FROM base AS desktop-gui', `FROM node:24 AS build-output
RUN mkdir -p /build/output/node_modules
RUN touch /build/output/node_modules/dependency.js /build/output/artifact.js
FROM base AS desktop-gui`);
const entrypoint = `#!/bin/sh
dependency_folders=/usr/local/share/atempo/dependency-folders.txt
while IFS= read -r folder; do
  mkdir -p "$folder"
done < "$dependency_folders"
`;

function checkFixture(dockerfileText, entrypointText = entrypoint) {
  const dir = mkdtempSync(join(tmpdir(), 'atempo-isolation-'));
  try {
    mkdirSync(join(dir, 'tests/docker-dependency-folders'), { recursive: true });
    mkdirSync(join(dir, 'docker'));
    copyFileSync(
      new URL('tests/docker-dependency-folders/dependency-folders.test.mjs', ROOT),
      join(dir, 'tests/docker-dependency-folders/dependency-folders.test.mjs'),
    );
    copyFileSync(
      new URL('tests/docker-dependency-folders/isolation-regression.test.mjs', ROOT),
      join(dir, 'tests/docker-dependency-folders/isolation-regression.test.mjs'),
    );
    writeFileSync(join(dir, 'Dockerfile'), dockerfileText);
    if (entrypointText !== null) writeFileSync(join(dir, 'docker/entrypoint.sh'), entrypointText);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(
      process.execPath,
      [
        '--test',
        '--test-reporter=tap',
        '--test-name-pattern',
        checkName,
        'tests/docker-dependency-folders/dependency-folders.test.mjs',
      ],
      { cwd: dir, encoding: 'utf8', env },
    );
    assert.match(result.stdout, /^# tests 1$/m, result.stderr);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('acepta rutas de dependencias en etapas posteriores de producción', () => {
  const result = checkFixture(`${dockerfile}
  FROM --platform=$TARGETPLATFORM node:24 AS production
RUN mkdir -p /srv/app/node_modules
FROM base AS packaging
RUN mkdir -p /work/node_modules
FROM packaging AS release
RUN mkdir -p /work/.venv
`);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('rechaza copiar a desktop-gui un directorio con dependencias desde otra etapa', () => {
  const result = checkFixture(
    `${dockerfileWithBuildOutput}COPY --from=build-output /build/output /work/output/\n`,
  );
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /Dockerfile desktop-gui[^\n]*\/work\/output\/node_modules\b/);
});

test('acepta copiar a desktop-gui solo el artefacto legítimo de la misma etapa', () => {
  const result = checkFixture(
    `${dockerfileWithBuildOutput}COPY --from=build-output /build/output/artifact.js /work/output/\n`,
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('acepta una etapa base indentada con plataforma y continuación', () => {
  const result = checkFixture(dockerfile.replace(
    baseDeclaration,
    '  FROM --platform=$BUILDPLATFORM \\\n    node:24 AS base',
  ));
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('rechaza que desktop-gui pierda la herencia de base aunque base siga presente', () => {
  const result = checkFixture(dockerfile.replace('FROM base AS desktop-gui', 'FROM debian:trixie AS desktop-gui'));
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /La etapa desktop-gui no hereda de base\./);
});

test('acepta que desktop-gui herede de base a través de una etapa intermedia', () => {
  const result = checkFixture(dockerfile.replace('FROM base AS desktop-gui', [
    'FROM base AS preparation',
    'FROM preparation AS desktop-gui',
  ].join('\n')));
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('acepta la preparación de carpetas en un heredoc ejecutado por el shell', () => {
  for (const header of ["RUN <<'SETUP'", "RUN <<-'SETUP' bash", "RUN sh <<'SETUP'"]) {
    const result = checkFixture(dockerfile.replace(`RUN ${setupCommand}`, `${header}\n${setupCommand}\nSETUP`));
    assert.equal(result.status, 0, `${header}\n${result.stdout}${result.stderr}`);
  }
});

test('acepta comentarios sobre node_modules en un heredoc ejecutado por el shell', () => {
  const result = checkFixture(dockerfile.replace(
    `RUN ${setupCommand}`,
    `RUN sh <<'SETUP'\n  # node_modules se prepara desde la lista\n${setupCommand}\nSETUP`,
  ));
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('acepta un comentario al final del comando de preparación en un heredoc de shell', () => {
  const result = checkFixture(dockerfile.replace(
    `RUN ${setupCommand}`,
    `RUN sh <<'SETUP'\n${setupCommand} # La lista incluye /work/node_modules y /work/.venv.\nSETUP`,
  ));
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('acepta un comentario al final del comando de preparación en un RUN de shell', () => {
  const result = checkFixture(dockerfile.replace(
    `RUN ${setupCommand}`,
    `RUN ${setupCommand} # La lista incluye /work/node_modules y /work/.venv.`,
  ));
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('rechaza rutas reales cuando el signo # forma parte de un argumento de RUN', () => {
  for (const command of [
    `mkdir -p '/work/cache #/node_modules'`,
    'mkdir -p "/work/cache #/node_modules"',
    'mkdir -p /work/cache#/node_modules',
    'mkdir -p \\#/work/node_modules',
    '["mkdir", "-p", "/work/cache #/node_modules"]',
  ]) {
    const result = checkFixture(`${dockerfile}RUN ${command}\n`);
    assert.equal(result.status, 1, `${command}\n${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /Dockerfile desktop-gui nombra una carpeta node_modules/, command);
  }
});

test('rechaza rutas de node_modules en comandos de un heredoc ejecutado por el shell', () => {
  const result = checkFixture(dockerfile.replace(
    `RUN ${setupCommand}`,
    `RUN sh <<'SETUP'\n${setupCommand}\nmkdir -p /work/node_modules\nSETUP`,
  ));
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /Dockerfile base nombra una carpeta node_modules/);
});

test('un heredoc que guarda texto no sustituye al comando de preparación', () => {
  for (const header of ["COPY <<'SETUP' /tmp/setup.txt", "RUN cat <<'SETUP' >/tmp/setup.txt"]) {
    const result = checkFixture(dockerfile.replace(`RUN ${setupCommand}`, `${header}\n${setupCommand}\nSETUP`));
    assert.equal(result.status, 1, `${header}\n${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /xargs mkdir/);
  }
});

test('ignora encabezados FROM escritos dentro de heredocs', () => {
  const result = checkFixture(dockerfile.replace(
    baseDeclaration,
    [
      '$&',
      "RUN cat <<-'SCRIPT' >/tmp/script && cat <<TEXT >/tmp/text",
      'FROM alpine AS production-test',
      '\tSCRIPT',
      'FROM alpine AS base',
      'TEXT',
    ].join('\n'),
  ));
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('comprueba las rutas después de un FROM aparente dentro de un heredoc', () => {
  const result = checkFixture(dockerfile.replace(
    'FROM base AS devcontainer',
    [
      'COPY <<TEXT /tmp/text',
      'FROM alpine AS production-test',
      'TEXT',
      'RUN mkdir /work/node_modules',
      '$&',
    ].join('\n'),
  ));
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stdout, /Dockerfile base nombra una carpeta node_modules/);
});

test('rechaza rutas de dependencias en la etapa base', () => {
  for (const path of ['/work/node_modules', '/work/.venv']) {
    const altered = dockerfile.replace(baseDeclaration, `${baseDeclaration}\nRUN mkdir ${path}`);
    const result = checkFixture(altered);
    assert.notEqual(result.status, 0, path);
    assert.match(result.stdout, /Dockerfile base nombra/);
  }
});

test('rechaza rutas de dependencias en los destinos de desarrollo y sus etapas intermedias', () => {
  const direct = dockerfile.replace('FROM base AS devcontainer', 'FROM base AS devcontainer\nRUN mkdir /work/node_modules');
  const indirect = dockerfile.replace('FROM base AS desktop-gui', [
    'FROM base AS preparation',
    'RUN mkdir /work/.venv',
    'FROM preparation AS desktop-gui',
  ].join('\n'));
  const gui = `${dockerfile}RUN mkdir /work/node_modules\n`;

  for (const [altered, stage] of [[direct, 'devcontainer'], [indirect, 'preparation'], [gui, 'desktop-gui']]) {
    const result = checkFixture(altered);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, new RegExp(`Dockerfile ${stage} nombra`));
  }
});

test('rechaza rutas de dependencias en el entrypoint', () => {
  for (const path of ['/work/node_modules', '/work/.venv']) {
    const result = checkFixture(dockerfile, `${entrypoint}\nmkdir ${path}\n`);
    assert.notEqual(result.status, 0, path);
    assert.match(result.stdout, /entrypoint nombra/);
  }
});

test('rechaza una etapa base ausente o duplicada', () => {
  const missing = dockerfile.replace(baseDeclaration, 'FROM node:24 AS renamed');
  const duplicated = `${dockerfile}\n  FROM --platform=$BUILDPLATFORM node:24 AS base\n`;
  for (const altered of [missing, duplicated]) {
    const result = checkFixture(altered);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /única etapa base/);
  }
});

test('rechaza la ausencia del entrypoint', () => {
  const result = checkFixture(dockerfile, null);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, new RegExp(`^not ok \\d+ - ${checkName}$`, 'm'));
  assert.match(result.stdout, /ENOENT[^\n]*[\\/]docker[\\/]entrypoint\.sh/);
});
