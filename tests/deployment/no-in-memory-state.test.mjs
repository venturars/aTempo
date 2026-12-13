import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const APP_MODULE_PATH = new URL('../../api-router/src/app.module.ts', import.meta.url);
const CREATE_SDK_PATH = new URL('../../sdk/src/composition/create-sdk.ts', import.meta.url);
const COMPOSE_PATH = new URL('../../docker-compose.production.yml', import.meta.url);

// Módulos sin importaciones relativas: Node quita los tipos y los carga directamente.
const persistenceConfig = await import(
  new URL('../../api-router/src/config/persistence.config.ts', import.meta.url).href
);
const persistenceMode = await import(
  new URL('../../sdk/src/composition/persistence-mode.ts', import.meta.url).href
);

test('AppModule no incluye MockApiModule cuando la persistencia es de producción', () => {
  const source = readFileSync(APP_MODULE_PATH, 'utf8');
  assert.match(
    source,
    /\.\.\.\(process\.env\.API_MOCK === 'true' && !isProductionPersistence\(\)\s*\?\s*\[MockApiModule\]\s*:\s*\[\]\)/,
    'El mock no se excluye en producción.',
  );
});

test('isProductionPersistence solo es verdadero con ATEMPO_PERSISTENCE=production', () => {
  assert.equal(persistenceConfig.isProductionPersistence({ ATEMPO_PERSISTENCE: 'production' }), true);
  assert.equal(persistenceConfig.isProductionPersistence({ ATEMPO_PERSISTENCE: 'development' }), false);
  assert.equal(persistenceConfig.isProductionPersistence({}), false);
});

test('la configuración de producción exige los almacenes reales al arrancar', () => {
  const env = { ATEMPO_PERSISTENCE: 'production' };
  assert.throws(() => persistenceConfig.requireProductionEnvironment(env));
  assert.doesNotThrow(() =>
    persistenceConfig.requireProductionEnvironment({
      ATEMPO_PERSISTENCE: 'production',
      API_POSTGRESQL_URL: 'http://api-postgresql:3001',
      ATEMPO_ADMIN_STATE_TOKEN: 'token-de-prueba',
      API_SQLITE_URL: 'http://api-sqlite:3002',
    }),
  );
});

test('el modo de persistencia acepta solo development o production', () => {
  assert.equal(persistenceMode.readPersistenceMode({}), 'development');
  assert.equal(persistenceMode.readPersistenceMode({ ATEMPO_PERSISTENCE: 'production' }), 'production');
  assert.throws(() => persistenceMode.readPersistenceMode({ ATEMPO_PERSISTENCE: 'staging' }));
});

test('createSdk valida la persistencia de producción antes de componer', () => {
  const source = readFileSync(CREATE_SDK_PATH, 'utf8');
  assert.match(
    source,
    /if \(persistence === 'production'\) assertProductionPersistence\(input\)/,
    'createSdk no exige la persistencia en producción.',
  );
});

test('en producción el directorio y las sesiones exigen almacén persistente', () => {
  assert.throws(() => persistenceMode.assertProductionPersistence({ adminState: undefined }, {}));
  assert.throws(() =>
    persistenceMode.assertProductionPersistence({ adminState: {}, readSqliteApiUrl: () => undefined }, {}),
  );
  assert.doesNotThrow(() =>
    persistenceMode.assertProductionPersistence(
      { adminState: {}, teacherSessionRepository: {} },
      {},
    ),
  );
  assert.doesNotThrow(() =>
    persistenceMode.assertProductionPersistence(
      { adminState: {}, readSqliteApiUrl: () => 'http://api-sqlite:3002' },
      {},
    ),
  );
});

test('el Compose de producción fija ATEMPO_PERSISTENCE=production en api-router', () => {
  const compose = readFileSync(COMPOSE_PATH, 'utf8');
  const apiRouter = compose.split(/^  api-router:\n/m)[1].split(/^  [a-z0-9-]+:\n/m)[0];
  assert.match(apiRouter, /^      ATEMPO_PERSISTENCE: production$/m, 'api-router no fija la persistencia de producción.');
});
