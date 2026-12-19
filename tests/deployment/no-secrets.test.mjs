import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ENV_EXAMPLE_PATH = new URL('../../.env.production.example', import.meta.url);
const COMPOSE_PATH = new URL('../../docker-compose.production.yml', import.meta.url);
const DOCKERFILE_PATH = new URL('../../Dockerfile', import.meta.url);
const GITIGNORE_PATH = new URL('../../.gitignore', import.meta.url);

// Claves que llevan una credencial: en la plantilla van vacías, nunca con valor.
const SECRET_KEYS = [
  'ATEMPO_ADMIN_STATE_TOKEN',
  'ATEMPO_SQLITE_SERVICE_TOKEN',
  'AUTH0_CLIENT_SECRET',
  'GROQ_API_KEY',
  'TURSO_AUTH_TOKEN',
  'RUSTFS_ACCESS_KEY',
  'RUSTFS_SECRET_KEY',
];

// Claves que el código lee de verdad. TURSO_DATABASE_URL no existe en el código: la URL de Turso va en SQLITE_DATABASE_URL.
const REQUIRED_KEYS = [
  'ATEMPO_PERSISTENCE',
  'ATEMPO_WEB_ORIGIN',
  'ATEMPO_PUBLIC_HOST',
  'SQLITE_DATABASE_URL',
  'TURSO_AUTH_TOKEN',
  'DATABASE_URL',
  'RUSTFS_ENDPOINT',
  ...SECRET_KEYS,
];

// Un valor con credenciales embebidas en una URL: usuario:clave@. Solo vale el marcador de la plantilla.
const URL_WITH_USERINFO = /[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]+:[^\s/@'"]+@/i;

function readEnvEntries() {
  const entries = new Map();
  for (const raw of readFileSync(ENV_EXAMPLE_PATH, 'utf8').split('\n')) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    assert.notEqual(separator, -1, `Línea sin formato CLAVE=valor: ${line.split('=')[0]}`);
    entries.set(line.slice(0, separator), line.slice(separator + 1));
  }
  return entries;
}

test('la plantilla de entorno declara las claves que el código lee', () => {
  const entries = readEnvEntries();
  for (const key of REQUIRED_KEYS) {
    assert.ok(entries.has(key), `Falta la clave ${key} en .env.production.example.`);
  }
});

test('la plantilla no trae valores en las claves de credenciales', () => {
  const entries = readEnvEntries();
  for (const key of SECRET_KEYS) {
    assert.equal(entries.get(key), '', `La clave ${key} tiene valor en la plantilla.`);
  }
});

test('la plantilla no trae URLs con credenciales reales', () => {
  const entries = readEnvEntries();
  for (const [key, value] of entries) {
    if (!URL_WITH_USERINFO.test(value)) continue;
    assert.match(
      value,
      /USUARIO:CONTRASENA@/,
      `La clave ${key} lleva credenciales fuera del marcador de la plantilla.`,
    );
  }
});

test('la plantilla no fija token ni query de autenticación en la URL de Turso', () => {
  const entries = readEnvEntries();
  const turso = entries.get('SQLITE_DATABASE_URL') ?? '';
  assert.doesNotMatch(turso, /authToken=/i, 'La URL de Turso lleva el token en la query.');
  assert.match(turso, /^libsql:\/\//, 'SQLITE_DATABASE_URL no usa el esquema libsql://.');
});

test('.env.production queda ignorado por Git y la plantilla se versiona', () => {
  const gitignore = readFileSync(GITIGNORE_PATH, 'utf8').split('\n').map((line) => line.trim());
  assert.ok(gitignore.includes('.env.*'), '.gitignore no ignora .env.*.');
  assert.ok(gitignore.includes('!.env.production.example'), '.gitignore no reincluye la plantilla.');
});

test('el Compose y el Dockerfile no asignan valores a claves de credenciales', () => {
  for (const path of [COMPOSE_PATH, DOCKERFILE_PATH]) {
    const code = readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'));
    for (const key of SECRET_KEYS) {
      const assignment = new RegExp(`\\b${key}\\b\\s*[:=]\\s*\\S`);
      const offending = code.find((line) => assignment.test(line));
      assert.equal(offending, undefined, `${path.pathname} asigna un valor a ${key}.`);
    }
    assert.doesNotMatch(
      code.join('\n'),
      URL_WITH_USERINFO,
      `${path.pathname} contiene una URL con credenciales.`,
    );
  }
});
