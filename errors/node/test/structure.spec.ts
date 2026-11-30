import { join } from 'node:path'
import ts from 'typescript'
import * as publicApi from '../src'

const INDEX_FILE = join(__dirname, '..', 'src', 'index.ts')

const EXPECTED_VALUE_NAMES = [
  'AtempoError',
  'ConfigurationError',
  'ConflictError',
  'NotFoundError',
  'PersistenceError',
  'ValidationError',
  'createErrorFactory',
  'labelParts',
]

const EXPECTED_TYPE_NAMES = [
  'AtempoErrorOptions',
  'ErrorCatalog',
  'ErrorFactory',
  'ErrorKind',
  'ErrorReason',
]

function readExportedNamesOfIndex(): string[] {
  const program = ts.createProgram({
    rootNames: [INDEX_FILE],
    options: {
      module: ts.ModuleKind.CommonJS,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      strict: true,
    },
  })
  const checker = program.getTypeChecker()
  const sourceFile = program.getSourceFile(INDEX_FILE)
  if (!sourceFile) {
    return []
  }
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile)
  if (!moduleSymbol) {
    return []
  }
  return checker
    .getExportsOfModule(moduleSymbol)
    .map((exported) => exported.getName())
}

describe('estructura de errors/node', () => {
  it('index exports the same names', () => {
    expect(Object.keys(publicApi).sort()).toEqual(EXPECTED_VALUE_NAMES)

    const allExpectedNames = [
      ...EXPECTED_VALUE_NAMES,
      ...EXPECTED_TYPE_NAMES,
    ].sort()
    expect(readExportedNamesOfIndex().sort()).toEqual(allExpectedNames)
  }, 30000)
})
