import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CONFIGURE_APP_PATH = new URL('../../api-router/src/configure-app.ts', import.meta.url);

// cookies.ts solo importa tipos: Node los quita al cargar el módulo y no hace falta compilar.
const cookies = await import(new URL('../../api-router/src/shared/cookies.ts', import.meta.url).href);

function withWebOrigin(value, run) {
  const previous = process.env.ATEMPO_WEB_ORIGIN;
  if (value === undefined) delete process.env.ATEMPO_WEB_ORIGIN;
  else process.env.ATEMPO_WEB_ORIGIN = value;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.ATEMPO_WEB_ORIGIN;
    else process.env.ATEMPO_WEB_ORIGIN = previous;
  }
}

test('CORS con credenciales solo para el origen configurado', () => {
  const source = readFileSync(CONFIGURE_APP_PATH, 'utf8');
  const options = /app\.enableCors\(\{([^}]*)\}\)/.exec(source)?.[1];
  assert.ok(options, 'configureApp no configura CORS.');
  assert.match(
    options,
    /\borigin:\s*configuredWebOrigin\(\)\s*,/,
    'configureApp no limita CORS al origen configurado con credenciales.',
  );
  assert.match(options, /\bcredentials:\s*true\b/, 'CORS no permite credenciales.');
  assert.doesNotMatch(source, /enableCors\(\)/, 'Queda un enableCors() sin origen.');
  assert.doesNotMatch(source, /origin: true|origin: '\*'|origin: \/\.\*/, 'CORS acepta cualquier origen.');
});

test('el origen web sale de ATEMPO_WEB_ORIGIN sin espacios', () => {
  withWebOrigin('  https://atempo-web.example.workers.dev  ', () => {
    assert.equal(cookies.configuredWebOrigin(), 'https://atempo-web.example.workers.dev');
  });
});

test('sin ATEMPO_WEB_ORIGIN el origen cae al de desarrollo', () => {
  withWebOrigin(undefined, () => {
    assert.equal(cookies.configuredWebOrigin(), cookies.defaultWebOrigin);
  });
  withWebOrigin('   ', () => {
    assert.equal(cookies.configuredWebOrigin(), cookies.defaultWebOrigin);
  });
});

test('isSecureRequest reconoce HTTPS por X-Forwarded-Proto de Caddy o Tunnel', () => {
  assert.equal(cookies.isSecureRequest({ secure: false, headers: { 'x-forwarded-proto': 'https' } }), true);
  assert.equal(cookies.isSecureRequest({ secure: false, headers: { 'x-forwarded-proto': ['https'] } }), true);
  assert.equal(cookies.isSecureRequest({ secure: false, headers: { 'x-forwarded-proto': 'https, http' } }), true);
  assert.equal(cookies.isSecureRequest({ secure: true, headers: {} }), true);
});

test('isSecureRequest no marca como segura una petición HTTP', () => {
  assert.equal(cookies.isSecureRequest({ secure: false, headers: {} }), false);
  assert.equal(cookies.isSecureRequest({ secure: false, headers: { 'x-forwarded-proto': 'http' } }), false);
});

test('las cookies de sesión son httpOnly, lax, en la ruta raíz y sin dominio fijado', () => {
  const secureRequest = { secure: false, headers: { 'x-forwarded-proto': 'https' } };
  const options = cookies.authCookieOptions(secureRequest);
  assert.equal(options.httpOnly, true);
  assert.equal(options.sameSite, 'lax');
  assert.equal(options.path, '/');
  assert.equal(options.secure, true);
  assert.equal(Object.hasOwn(options, 'domain'), false, 'La cookie no debe fijar dominio.');
});

test('sin HTTPS la cookie no se marca Secure', () => {
  const options = cookies.authCookieOptions({ secure: false, headers: {} });
  assert.equal(options.secure, false);
});

test('la lectura de cookies ignora las vacías y decodifica el valor', () => {
  assert.equal(cookies.readCookie('atempo_access=a%20b; x=1', cookies.accessCookieName), 'a b');
  assert.equal(cookies.readCookie('atempo_access=', cookies.accessCookieName), undefined);
  assert.equal(cookies.readCookie(undefined, cookies.accessCookieName), undefined);
});
