import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const DOCKERFILE_PATH = new URL('../../Dockerfile', import.meta.url);
const RUNTIME_STAGES = [
  'api-router-runtime',
  'api-postgresql-runtime',
  'api-rustfs-runtime',
  'api-sqlite-runtime',
];

// El Dockerfile no tiene parser: cada etapa empieza en una línea «FROM ... AS nombre».
function readStages() {
  const dockerfile = readFileSync(DOCKERFILE_PATH, 'utf8');
  const stages = new Map();
  const parts = dockerfile.split(/^(?=FROM )/m).filter((text) => text.startsWith('FROM '));
  for (const text of parts) {
    const name = text.match(/^FROM \S+ AS (\S+)/m)?.[1];
    if (name) stages.set(name, text);
  }
  return stages;
}

function codeLines(text) {
  return text.split('\n').filter((line) => !line.trim().startsWith('#'));
}

test('cada API de producción tiene una etapa de build y una etapa runtime', () => {
  const stages = readStages();
  for (const runtime of RUNTIME_STAGES) {
    assert.ok(stages.has(runtime), `Falta la etapa ${runtime}.`);
  }
  assert.ok(stages.has('node-build'), 'Falta la etapa node-build.');
  assert.ok(stages.has('python-build'), 'Falta la etapa python-build.');
});

test('las etapas runtime arrancan como node y no como root', () => {
  const stages = readStages();
  for (const runtime of RUNTIME_STAGES) {
    const lines = codeLines(stages.get(runtime));
    assert.ok(
      lines.includes('USER node'),
      `La etapa ${runtime} no fija USER node.`,
    );
    assert.equal(
      lines.some((line) => /^USER (root|0)\b/.test(line.trim())),
      false,
      `La etapa ${runtime} vuelve a root.`,
    );
  }
});

test('las etapas runtime solo copian desde una etapa de build', () => {
  const stages = readStages();
  for (const runtime of RUNTIME_STAGES) {
    const copies = codeLines(stages.get(runtime)).filter((line) => /^\s*COPY\b/.test(line));
    assert.ok(copies.length > 0, `La etapa ${runtime} no copia nada.`);
    for (const line of copies) {
      assert.match(line, /--from=/, `La etapa ${runtime} copia del contexto: ${line.trim()}`);
    }
  }
});

test('ninguna etapa runtime instala dependencias ni monta código al arrancar', () => {
  const stages = readStages();
  for (const runtime of RUNTIME_STAGES) {
    const text = codeLines(stages.get(runtime)).join('\n');
    const cmd = text.match(/^CMD .+$/m)?.[0] ?? '';
    assert.ok(cmd.length > 0, `La etapa ${runtime} no define CMD.`);
    assert.doesNotMatch(cmd, /install|pnpm|npm|pip/, `El CMD de ${runtime} instala algo al arrancar.`);
    assert.doesNotMatch(text, /^\s*(VOLUME|ENTRYPOINT)\b/m, `La etapa ${runtime} declara volumen o entrypoint de desarrollo.`);
    assert.doesNotMatch(text, /^\s*RUN .*pnpm install/m, `La etapa ${runtime} ejecuta pnpm install.`);
  }
});
