// Fronteras entre capas. El mapa está en docs/ARCHITECTURE.md.
//   docker compose run --rm api-router pnpm exec depcruise --config .dependency-cruiser.cjs src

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
      name: 'sin-persistencia',
      comment: 'api-router habla con la SDK, nunca con la persistencia.',
      severity: 'error',
      from: { path: '^src/' },
      to: {
        path: 'api-postgresql|api-sqlite|api-rustfs|data-access|(^|/)node_modules/(@types/)?pg/|^pg(/|$)',
      },
    },
    {
      name: 'sdk-solo-como-tipo-fuera-de-la-composicion',
      comment:
        'Solo la raíz de composición, el mapeo de errores y los datos de ejemplo del mock usan la SDK como valor.',
      severity: 'error',
      from: {
        path: '^src/',
        pathNot: [
          '^src/shared/atempo-sdk\\.module\\.ts$',
          '^src/contract/map-app-error\\.ts$',
          // Reexporta el código del QR de la SDK para la prueba e2e del mock.
          '^src/mock-api/sample-data\\.ts$',
        ],
      },
      to: {
        path: '(^|/)sdk/(src|dist)/|(^|/)node_modules/atempo-sdk/',
        dependencyTypesNot: ['type-only'],
      },
    },
    {
      name: 'services-sin-controllers-ni-filtros',
      severity: 'error',
      from: { path: '\\.service\\.ts$' },
      to: { path: '\\.(controller|filter)\\.ts$' },
    },
    {
      name: 'contract-y-shared-sin-controllers-ni-services',
      severity: 'error',
      from: { path: '^src/(contract|shared)/' },
      to: { path: '\\.(controller|service)\\.ts$' },
    },
    {
      name: 'solo-la-raiz-importa-el-mock',
      comment: 'El mock se carga solo desde app.module.ts.',
      severity: 'error',
      from: {
        path: '^src/',
        pathNot: ['^src/mock-api/', '^src/app\\.module\\.ts$'],
      },
      to: { path: '^src/mock-api/' },
    },
    {
      name: 'auth0-solo-desde-su-modulo',
      comment:
        'La infraestructura de Auth0 se usa a través de IdentityProvider; solo auth.module.ts la importa.',
      severity: 'error',
      from: {
        path: '^src/',
        pathNot: ['^src/auth/auth\\.module\\.ts$', '^src/auth/auth0-'],
      },
      to: { path: '^src/auth/auth0-' },
    },
    {
      name: 'auth0-sin-controllers-services-ni-dtos',
      severity: 'error',
      from: { path: '^src/auth/auth0-' },
      to: { path: '\\.(controller|service|dto)\\.ts$' },
    },
  ],
  options: {
    // Incluye los import que solo traen tipos.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
  },
}
