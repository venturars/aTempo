// Fronteras entre capas. El mapa está en docs/ARCHITECTURE.md.
//   docker compose run --rm api-postgresql pnpm exec depcruise --config .dependency-cruiser.cjs src

const PRESENTATION = '\\.(controller|dto|filter)\\.ts$'

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'sin-ciclos',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'solo-postgres-usa-data-access',
      comment: 'El resto del servicio depende de los contratos de cada módulo.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/postgres/' },
      to: { path: 'data-access/postgres' },
    },
    {
      name: 'sin-pg',
      comment: 'Nest no escribe SQL: pg solo lo usan los tests de test/db/.',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '(^|/)node_modules/(@types/)?pg/' },
    },
    {
      name: 'solo-los-modulos-eligen-infraestructura',
      severity: 'error',
      from: { path: '^src/', pathNot: ['^src/postgres/', '\\.module\\.ts$'] },
      to: { path: '^src/postgres/' },
    },
    {
      name: 'infraestructura-sin-presentacion-ni-servicios',
      severity: 'error',
      from: { path: '^src/postgres/' },
      to: { path: [PRESENTATION, '\\.service\\.ts$'] },
    },
    {
      name: 'aplicacion-sin-presentacion',
      severity: 'error',
      from: {
        path: '\\.(service|repository)\\.ts$|database-check\\.ts$',
        pathNot: '^src/postgres/',
      },
      to: { path: PRESENTATION },
    },
    {
      name: 'shared-no-importa-capas',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: '^src/', pathNot: '^src/shared/' },
    },
    {
      name: 'sin-sdk-ni-api-router',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: 'atempo-sdk|api-router|(^|/)sdk/(src|dist)/' },
    },
  ],
  options: {
    // Incluye los import que solo traen tipos.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
  },
}
