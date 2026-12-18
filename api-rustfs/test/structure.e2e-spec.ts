import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const serviceRoot = resolve(__dirname, '..')
const sourceRoot = join(serviceRoot, 'src')

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) {
      return listSourceFiles(path)
    }
    return path.endsWith('.ts') ? [path] : []
  })
}

describe('api-rustfs structure (e2e)', () => {
  it('api-rustfs does not depend on minio', () => {
    const packageJson = readFileSync(join(serviceRoot, 'package.json'), 'utf8')

    expect(packageJson.toLowerCase()).not.toContain('minio')
  })

  it('api-rustfs does not import minio or create an S3 client in src', () => {
    const offenders = listSourceFiles(sourceRoot).filter((file) => {
      const content = readFileSync(file, 'utf8').toLowerCase()
      return content.includes('minio') || content.includes('s3client')
    })

    expect(offenders).toEqual([])
  })

  it('api-rustfs has no src/rustfs folder', () => {
    expect(existsSync(join(sourceRoot, 'rustfs'))).toBe(false)
  })
})
