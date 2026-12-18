import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WORKFLOW_PATH = new URL('../../.github/workflows/update-apm-dependency.yml', import.meta.url);
const DOCKERFILE_PATH = new URL('../../Dockerfile', import.meta.url);

// El proyecto no tiene parser de YAML: cada paso empieza en una línea "      - " bajo steps.
function readSteps() {
  const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
  const stepsBlock = workflow.split(/^    steps:\n/m)[1];
  return stepsBlock
    .split(/^(?=      - )/m)
    .filter((text) => text.startsWith('      - '))
    .map((text) => ({
      text,
      name: text.match(/^      - name: (.+)$/m)?.[1],
    }));
}

function findStepIndex(steps, name) {
  const index = steps.findIndex((step) => step.name === name);
  assert.notEqual(index, -1, `No existe el paso «${name}».`);
  return index;
}

function codeLines(text) {
  return text.split('\n').filter((line) => !line.trim().startsWith('#'));
}

test('instala APM con la versión y el checksum del Dockerfile', () => {
  const steps = readSteps();
  const installStep = steps[findStepIndex(steps, 'Instalar APM')];
  const code = codeLines(installStep.text).join('\n');
  const dockerfile = readFileSync(DOCKERFILE_PATH, 'utf8');

  for (const argument of ['APM_VERSION', 'APM_SHA256_ARM64', 'APM_SHA256_X86_64']) {
    assert.match(dockerfile, new RegExp(`^ARG ${argument}=\\S+`, 'm'), `El Dockerfile no define ${argument}.`);
    assert.ok(code.includes(argument), `El paso no lee ${argument}.`);
  }
  assert.match(code, /Dockerfile/);
  assert.match(code, /uname -m/);
  assert.match(code, /releases\/download\/v\$\{APM_VERSION\}/);
  assert.match(code, /curl -fsSL/);
  assert.match(code, /sha256sum -c/);
  assert.ok(!code.includes('aka.ms/apm-unix'), 'El paso sigue usando aka.ms/apm-unix.');
  assert.ok(
    code.indexOf('sha256sum -c') < code.indexOf('tar -xzf'),
    'El checksum se verifica después de extraer el binario.',
  );
  assert.match(code, /Arquitectura sin binario de APM/);
  assert.match(code, /El Dockerfile no define/);
  assert.match(code, /GITHUB_PATH/);

  const workflow = readFileSync(WORKFLOW_PATH, 'utf8');
  assert.ok(!workflow.includes('aka.ms/apm-unix'), 'El workflow referencia aka.ms/apm-unix.');
  assert.ok(!/APM_VERSION=\d/.test(workflow), 'El workflow duplica la versión de APM.');
  assert.ok(!/[0-9a-f]{64}/.test(workflow), 'El workflow duplica un checksum.');
});

test('regenera el lock con apm install --no-frozen y no usa apm update', () => {
  const steps = readSteps();
  const workflowCode = steps.flatMap((step) => codeLines(step.text)).join('\n');
  const updateStep = steps.find((step) => /self-release\.py set/.test(step.text));

  assert.ok(updateStep, 'No hay un paso que cambie la dependencia con self-release.py set.');
  const updateCode = codeLines(updateStep.text).join('\n');
  assert.match(updateCode, /apm install --no-frozen/);
  assert.ok(
    updateCode.indexOf('self-release.py set') < updateCode.indexOf('apm install --no-frozen'),
    'El lock se regenera antes de cambiar la dependencia.',
  );
  assert.ok(!/\bapm update\b/.test(workflowCode), 'El workflow sigue ejecutando apm update.');
});

test('CI=1 apm install --frozen va antes de crear la pull request', () => {
  const steps = readSteps();
  const updateIndex = steps.findIndex((step) => /apm install --no-frozen/.test(step.text));
  const checkIndex = steps.findIndex((step) => /CI=1 apm install --frozen/.test(step.text));
  const pullRequestIndex = steps.findIndex((step) => /uses: peter-evans\/create-pull-request@/.test(step.text));

  assert.notEqual(updateIndex, -1);
  assert.notEqual(checkIndex, -1, 'No hay un paso con CI=1 apm install --frozen.');
  assert.notEqual(pullRequestIndex, -1);
  assert.ok(updateIndex < checkIndex, 'La comprobación va antes de regenerar el lock.');
  assert.ok(checkIndex < pullRequestIndex, 'La comprobación va después de crear la pull request.');
});

test('el paso frozen no tiene continue-on-error ni if que lo salte', () => {
  const steps = readSteps();
  const checkStep = steps.find((step) => /CI=1 apm install --frozen/.test(step.text));

  assert.ok(checkStep, 'No hay un paso con CI=1 apm install --frozen.');
  const code = codeLines(checkStep.text).join('\n');
  assert.ok(!/continue-on-error/.test(code), 'El paso frozen tiene continue-on-error.');
  assert.ok(!/^\s+if:/m.test(code), 'El paso frozen tiene una condición if.');
  assert.ok(!/\|\|\s*(true|:)/.test(code), 'El paso frozen ignora su fallo con || true.');
  assert.ok(!/^\s*set \+e/m.test(code), 'El paso frozen desactiva set -e.');
});
