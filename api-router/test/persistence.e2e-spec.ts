import { Test } from '@nestjs/testing'
import { AppModule } from '../src/app.module'
import {
  isProductionPersistence,
  requireProductionEnvironment,
} from '../src/config/persistence.config'

const productionEnvironment = {
  ATEMPO_PERSISTENCE: 'production',
  API_POSTGRESQL_URL: 'http://api-postgresql:3001',
  ATEMPO_ADMIN_STATE_TOKEN: 'valor-de-prueba',
  API_SQLITE_URL: 'http://api-sqlite:3002',
}

function withEnvironment(values: Record<string, string | undefined>) {
  const previous = { ...process.env }
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  return () => {
    process.env = previous
  }
}

describe('Persistencia de producción (e2e)', () => {
  it('reconoce el modo de producción solo con ATEMPO_PERSISTENCE=production', () => {
    expect(isProductionPersistence({ ATEMPO_PERSISTENCE: 'production' })).toBe(
      true,
    )
    expect(isProductionPersistence({})).toBe(false)
  })

  it('nombra la clave que falta y no muestra ningún valor', () => {
    const restore = withEnvironment({
      ...productionEnvironment,
      API_SQLITE_URL: undefined,
    })
    try {
      expect(() => requireProductionEnvironment()).toThrow(
        'Falta configuración obligatoria en producción: API_SQLITE_URL.',
      )
    } finally {
      restore()
    }
  })

  it('no arranca el módulo de la aplicación sin la configuración de producción', async () => {
    const restore = withEnvironment({
      ...productionEnvironment,
      ATEMPO_ADMIN_STATE_TOKEN: undefined,
    })
    try {
      await expect(
        Test.createTestingModule({ imports: [AppModule] }).compile(),
      ).rejects.toThrow('ATEMPO_ADMIN_STATE_TOKEN')
    } finally {
      restore()
    }
  })

  it('excluye el mock del panel en producción aunque API_MOCK esté activo', async () => {
    const restore = withEnvironment({
      ...productionEnvironment,
      API_MOCK: 'true',
    })
    try {
      // El decorador de AppModule se evalúa al cargarlo: se carga en un registro limpio.
      jest.resetModules()
      const { AppModule: Isolated } = await import('../src/app.module')
      const { MockApiModule: Mock } =
        await import('../src/mock-api/mock-api.module')
      const imports: unknown[] = Reflect.getMetadata('imports', Isolated)
      expect(imports).not.toContain(Mock)
    } finally {
      restore()
    }
  })
})
