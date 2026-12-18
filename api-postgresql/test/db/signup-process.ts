import { createSdk } from '../../../sdk/src/composition/create-sdk'
import { createPostgresAdminDirectoryStore } from '../../../sdk/src/infrastructure/postgres-admin-directory-store'

const adminState = createPostgresAdminDirectoryStore({
  readApiUrl: () => process.argv[2],
  readToken: () => 'admin-directory-db-test',
})
const command = {
  name: 'Neoland',
  taxId: 'B87654321',
  firstName: 'Ventura',
  lastName: 'Rodriguez',
  identificationDocument: '12345678A',
  email: 'profesor@atempo.test',
  idempotency: {
    key: '98b87496-7401-41c5-8629-ec29d3ecc21a',
    actorId: 'auth0|one',
    actorEmail: 'profesor@atempo.test',
  },
}
createSdk({ adminState })
  .createOrganization(command)
  .then((result) => process.stdout.write(JSON.stringify(result)))
  .catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
