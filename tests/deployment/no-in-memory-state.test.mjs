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

test('AppModule monta las rutas de asistencia siempre y el mock solo fuera de producción', () => {
  const source = readFileSync(APP_MODULE_PATH, 'utf8');
  assert.match(
    source,
    /^\s*AttendanceModule,$/m,
    'AttendanceModule no se monta sin condición.',
  );
  assert.match(
    source,
    /\.\.\.\(process\.env\.API_MOCK === 'true' && !isProductionPersistence\(\)\s*\?\s*\[MockApiModule\]\s*:\s*\[\]\)/,
    'El mock no se excluye en producción.',
  );
});

test('las rutas de asistencia no dependen de los datos de ejemplo', () => {
  for (const file of [
    'attendance/attendance.module.ts',
    'attendance/attendance.service.ts',
    'attendance/sessions.controller.ts',
    'attendance/check-ins.controller.ts',
    'attendance/student-attendances.controller.ts',
    'attendance/courses.controller.ts',
  ]) {
    const source = readFileSync(new URL(`../../api-router/src/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /sample-data|sampleStudents|mock-api/, `${file} importa el mock.`);
  }
});

test('las rutas de asistencia siguen declaradas con sus caminos del contrato', () => {
  const read = (file) => readFileSync(new URL(`../../api-router/src/attendance/${file}`, import.meta.url), 'utf8');
  const sessions = read('sessions.controller.ts');
  for (const path of [
    "@Controller('sessions')",
    "@Get(':sessionId/attendances')",
    "@Post(':sessionId/open')",
    "@Post(':sessionId/close')",
    "@Get(':sessionId/check-in-code')",
    "@Put(':sessionId/attendances/:studentId')",
  ]) {
    assert.ok(sessions.includes(path), `Falta ${path}.`);
  }
  assert.ok(read('check-ins.controller.ts').includes("@Controller('check-ins')"));
  assert.ok(read('student-attendances.controller.ts').includes("@Controller('students/me/attendances')"));
  assert.ok(read('courses.controller.ts').includes(":courseId/students"));
});

test('el roster de la asistencia sale del directorio y el de ejemplo solo con el mock', () => {
  const service = readFileSync(new URL('../../api-router/src/attendance/attendance.service.ts', import.meta.url), 'utf8');
  assert.match(service, /this\.sdk\.plannedAttendance\.listCourseStudents\(\{\s*courseId,\s*actorEmail: this\.actorEmail\(email\)/, 'El roster no está acotado al curso y a la identidad del docente.');
  assert.match(service, /@Optional\(\)\s*\n\s*@Inject\(MOCK_ROSTER\)/, 'El roster de ejemplo no es opcional.');
});

test('isProductionPersistence solo es verdadero con ATEMPO_PERSISTENCE=production', () => {
  assert.equal(persistenceConfig.isProductionPersistence({ ATEMPO_PERSISTENCE: 'production' }), true);
  assert.equal(persistenceConfig.isProductionPersistence({ ATEMPO_PERSISTENCE: 'development' }), false);
  assert.equal(persistenceConfig.isProductionPersistence({}), false);
});

test('la configuración de producción exige los almacenes reales al arrancar', () => {
  const env = {
    ATEMPO_PERSISTENCE: 'production',
    API_POSTGRESQL_URL: 'http://api-postgresql:3001',
    ATEMPO_ADMIN_STATE_TOKEN: 'token-de-prueba',
    API_SQLITE_URL: 'http://api-sqlite:3002',
    ATEMPO_WEB_ORIGIN: 'https://atempo-web.example.workers.dev',
  };
  assert.throws(
    () => persistenceConfig.requireProductionEnvironment(env),
    /ATEMPO_SQLITE_SERVICE_TOKEN/,
  );
  assert.doesNotThrow(() =>
    persistenceConfig.requireProductionEnvironment({
      ...env,
      ATEMPO_SQLITE_SERVICE_TOKEN: 'token-sqlite-de-prueba',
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
