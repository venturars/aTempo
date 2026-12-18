// Fronteras entre capas. El mapa está en docs/ARCHITECTURE.md.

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
      name: 'solo-la-composicion-usa-data-access',
      comment: 'create-app.ts inyecta el acceso al almacén en los routers.',
      severity: 'error',
      from: { path: '^src/', pathNot: '^src/create-app\\.ts$' },
      to: { path: '(^|/)(@atempo/data-access-rustfs|data-access/rustfs)(/|$)' },
    },
    {
      name: 'sin-cliente-s3-directo',
      comment: 'El cliente S3 vive en data-access/rustfs.',
      severity: 'error',
      from: { path: '^src/' },
      to: { path: '(^|/)(@aws-sdk/client-s3|minio)(/|$)' },
    },
    {
      name: 'presentacion-sin-composicion',
      severity: 'error',
      from: { path: '^src/(health|justifications|openapi)/' },
      to: { path: '^src/(create-app|main)\\.ts$' },
    },
    {
      name: 'shared-no-importa-capas',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: '^src/', pathNot: '^src/shared/' },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules|(^|/)data-access/rustfs/' },
  },
}
