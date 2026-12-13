import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const COMPOSE_PATH = new URL('../../docker-compose.production.yml', import.meta.url);

// El Compose no tiene parser de YAML: cada servicio es un bloque «  nombre:» bajo services:.
function readServices() {
  const compose = readFileSync(COMPOSE_PATH, 'utf8');
  const servicesBlock = compose.split(/^services:\n/m)[1].split(/^volumes:/m)[0];
  const services = new Map();
  for (const text of servicesBlock.split(/^(?=  [a-z0-9-]+:\s*$)/m)) {
    const name = text.match(/^  ([a-z0-9-]+):\s*$/m)?.[1];
    if (name) services.set(name, text);
  }
  return { compose, services };
}

// Los valores comunes llegan por la referencia *api-defaults, que define restart y seguridad.
function readAnchorBlock(compose) {
  return compose.split(/^x-api-defaults: &api-defaults\n/m)[1].split(/^services:/m)[0];
}

const API_PORTS = {
  'api-router': 3000,
  'api-postgresql': 3001,
  'api-sqlite': 3002,
  'api-rustfs': 3003,
};

test('todos los servicios de producción leen .env.production por env_file', () => {
  const { services } = readServices();
  for (const name of ['caddy', ...Object.keys(API_PORTS)]) {
    assert.ok(services.has(name), `Falta el servicio ${name}.`);
    assert.match(
      services.get(name),
      /^    env_file: \.env\.production$/m,
      `El servicio ${name} no lee .env.production por env_file.`,
    );
  }
});

test('todos los servicios de producción se reinician solos', () => {
  const { compose, services } = readServices();
  const anchor = readAnchorBlock(compose);
  assert.match(anchor, /^  restart: unless-stopped$/m, 'El ancla no fija restart.');
  for (const name of ['caddy', ...Object.keys(API_PORTS)]) {
    const text = services.get(name);
    const restartFromAnchor = /^    <<: \*api-defaults$/m.test(text);
    const restartInline = /^    restart: /m.test(text);
    assert.ok(restartFromAnchor || restartInline, `El servicio ${name} no tiene restart.`);
  }
});

test('cada API de producción tiene un healthcheck sobre su /health', () => {
  const { services } = readServices();
  for (const [name, port] of Object.entries(API_PORTS)) {
    const text = services.get(name);
    assert.match(text, /^    healthcheck:$/m, `Falta healthcheck en ${name}.`);
    assert.ok(
      text.includes(`http://127.0.0.1:${port}/health`),
      `El healthcheck de ${name} no sondea /health en el puerto ${port}.`,
    );
  }
});

test('api-router espera a las APIs sanas antes de arrancar', () => {
  const { services } = readServices();
  const text = services.get('api-router');
  for (const dependency of ['api-postgresql', 'api-sqlite', 'api-rustfs']) {
    assert.match(
      text,
      new RegExp(`^      ${dependency}:\\n        condition: service_healthy$`, 'm'),
      `api-router no espera a ${dependency} sano.`,
    );
  }
});

test('ningún servicio de producción monta código ni el fichero de SQLite local', () => {
  const { compose } = readServices();
  const bindMounts = compose
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^- \.{1,2}\//.test(line) || /^- \//.test(line));
  assert.deepEqual(
    bindMounts,
    ['- ./Caddyfile:/etc/caddy/Caddyfile:ro'],
    'Solo el Caddyfile puede montarse desde la carpeta del proyecto.',
  );
  assert.doesNotMatch(compose, /api-sqlite-data/, 'El volumen local de SQLite sigue en producción.');
  assert.doesNotMatch(compose, /api-sqlite\.sqlite/, 'El Compose de producción apunta a un fichero local de SQLite.');
});
