import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WORKFLOW_PATH = new URL(
  '../../.github/workflows/deploy-production.yml',
  import.meta.url,
);
const workflow = readFileSync(WORKFLOW_PATH, 'utf8');

function stepThatEnsuresToken() {
  const start = workflow.indexOf('- name: Asegurar la credencial de servicio SQLite en la VM');
  assert.notEqual(start, -1, 'Falta el paso que asegura la credencial de SQLite.');
  const next = workflow.indexOf('\n      - name:', start + 1);
  return workflow.slice(start, next === -1 ? undefined : next);
}

test('el workflow toma la credencial de SQLite de un secreto, nunca de un valor fijo', () => {
  const step = stepThatEnsuresToken();
  assert.match(
    step,
    /ATEMPO_SQLITE_SERVICE_TOKEN: \$\{\{ secrets\.ATEMPO_SQLITE_SERVICE_TOKEN \}\}/,
    'El paso no lee el secreto ATEMPO_SQLITE_SERVICE_TOKEN.',
  );
  const assignments = step
    .split('\n')
    .filter((line) => /ATEMPO_SQLITE_SERVICE_TOKEN\s*=/.test(line) || /ATEMPO_SQLITE_SERVICE_TOKEN=/.test(line));
  for (const line of assignments) {
    assert.doesNotMatch(
      line,
      /ATEMPO_SQLITE_SERVICE_TOKEN=[A-Za-z0-9]/,
      `El workflow fija un valor de credencial: ${line.trim()}`,
    );
  }
});

test('el workflow valida el secreto antes de copiar nada a la VM', () => {
  const step = stepThatEnsuresToken();
  assert.match(step, /Falta el secreto ATEMPO_SQLITE_SERVICE_TOKEN/, 'No comprueba que el secreto exista.');
  assert.match(step, /\*\[!A-Za-z0-9\._~-\]\*/, 'No valida los caracteres del secreto.');
  assert.ok(step.indexOf('exit 1') < step.indexOf('scp '), 'No se detiene antes de copiar.');
});

test('el workflow escribe la credencial en .env.production de la VM y borra el temporal', () => {
  const step = stepThatEnsuresToken();
  assert.match(step, /scp -i "\$HOME\/\.ssh\/id_ed25519"/, 'No copia nada a la VM con la clave SSH.');
  assert.match(step, /\$ATEMPO_VM_USER@\$ATEMPO_VM_HOST/, 'No usa el host y usuario de la VM.');
  assert.match(step, /\.env\.sqlite-service\.tmp/, 'No usa un archivo temporal para el valor.');
  assert.match(step, /grep -q '\^ATEMPO_SQLITE_SERVICE_TOKEN=' \.env\.production/, 'No comprueba si la clave ya existe.');
  assert.match(step, /sed -i .*ATEMPO_SQLITE_SERVICE_TOKEN/, 'No reemplaza la clave existente.');
  assert.match(step, />> \.env\.production/, 'No añade la clave cuando falta.');
  assert.match(step, /rm -f \.env\.sqlite-service\.tmp/, 'No borra el archivo temporal de la VM.');
  assert.ok(
    workflow.indexOf('- name: Asegurar la credencial de servicio SQLite en la VM') <
      workflow.indexOf('- name: Desplegar las APIs en la VM'),
    'El paso va después del despliegue.',
  );
});

test('el smoke se ejecuta con sudo para poder consultar los contenedores', () => {
  assert.match(
    workflow,
    /sudo env SMOKE_PUBLIC_URL='[^']+' bash scripts\/smoke-deploy\.sh/,
    'El smoke no usa sudo para docker compose.',
  );
});
