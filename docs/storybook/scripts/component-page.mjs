import fs from 'node:fs'
import ts from 'typescript'

// Una historia de componente declara `component` en su meta y pinta un componente de atempo-ui.
// De ella sale una página con el uso en JSX de cada historia y la tabla de props del componente.
// Solo se lee el código con el parser de TypeScript: no hace falta instalar ui/ para generar la guía.

// Devuelve null si la historia no es de componente: entonces se escribe como HTML.
export function readComponentStory(file, source) {
  const story = parseFile(file, source)
  const meta = findMeta(story)
  if (!meta) return null
  const component = meta.get('component')
  if (!component) return null
  if (!ts.isIdentifier(component)) fail('component tiene que ser el nombre del componente')

  const title = meta.get('title')
  if (!title || !ts.isStringLiteral(title)) fail('La historia no tiene título')

  const sharedArgs = readArgs(meta.get('args'), 'meta') ?? []
  const examples = findStories(story).map((entry) => {
    const name = entry.fields.get('name')
    if (!name || !ts.isStringLiteral(name)) fail(`La historia ${entry.exportName} no tiene name`)
    const ownArgs = readArgs(entry.fields.get('args'), entry.exportName)
    if (!ownArgs) fail(`La historia ${entry.exportName} no tiene args`)
    return { name: name.text, jsx: printJsx(component.text, mergeArgs(ownArgs, sharedArgs)) }
  })
  if (examples.length === 0) fail('La historia de componente no exporta ninguna historia')

  return { title: title.text, component: component.text, examples }
}

// Parsea una sola vez los ficheros de ui/src (una lista de rutas) para todas las historias.
export function readUiSource(uiFiles) {
  const files = uiFiles.map((file) => parseFile(file, fs.readFileSync(file, 'utf8')))
  return { files, aliases: typeAliases(files) }
}

// Lee de ui/src el tipo <Componente>Props, los valores por defecto del componente
// y los tipos de objeto que usan sus props (por ejemplo, PaginationLabels).
export function readComponentProps({ files, aliases }, componentName) {
  const propsName = `${componentName}Props`
  const propsType = aliases.get(propsName)
  if (!propsType) fail(`ui/src no define el tipo ${propsName}`)

  const ownMembers = []
  const otherParts = []
  for (const part of typeParts(propsType.type)) {
    if (ts.isTypeLiteralNode(part)) ownMembers.push(...propertiesOf(part, propsName))
    else otherParts.push(part.getText())
  }

  const defaults = readDefaults(files, componentName)
  const props = ownMembers.map((member) => ({
    name: propertyName(member.name),
    type: typeText(member.type, aliases),
    required: !member.questionToken,
    fallback: defaults.get(propertyName(member.name)) ?? null
  }))

  const shapes = []
  for (const member of ownMembers) {
    const shape = objectShape(member.type, aliases)
    if (shape && !shapes.some((item) => item.name === shape.name)) shapes.push(shape)
  }

  // Valores por defecto de props que no son propias, como el className de PasswordInput.
  const ownNames = new Set(props.map((prop) => prop.name))
  const otherDefaults = [...defaults]
    .filter(([name]) => !ownNames.has(name))
    .map(([name, fallback]) => ({ name, fallback }))

  return { props, otherParts, otherDefaults, shapes }
}

function parseFile(file, source) {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
}

// `const meta = { ... } satisfies Meta<...>`: devuelve sus campos por nombre.
function findMeta(story) {
  for (const statement of story.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (declaration.name.getText() !== 'meta' || !declaration.initializer) continue
      const object = unwrap(declaration.initializer)
      if (ts.isObjectLiteralExpression(object)) return fieldsOf(object)
    }
  }
  return null
}

// `export const Nombre: Story = { name, args }`, en el orden del fichero.
function findStories(story) {
  const stories = []
  for (const statement of story.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const exported = statement.modifiers?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)
    if (!exported) continue
    for (const declaration of statement.declarationList.declarations) {
      const object = declaration.initializer && unwrap(declaration.initializer)
      if (!object || !ts.isObjectLiteralExpression(object)) continue
      stories.push({ exportName: declaration.name.getText(), fields: fieldsOf(object) })
    }
  }
  return stories
}

function unwrap(node) {
  let current = node
  while (
    ts.isSatisfiesExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function fieldsOf(object) {
  const fields = new Map()
  for (const property of object.properties) {
    if (ts.isSpreadAssignment(property)) fail('Las historias no pueden usar ... (spread): escribe cada prop')
    if (ts.isPropertyAssignment(property)) fields.set(propertyName(property.name), property.initializer)
    if (ts.isShorthandPropertyAssignment(property)) fields.set(property.name.text, property.name)
  }
  return fields
}

function readArgs(node, owner) {
  if (!node) return null
  const object = unwrap(node)
  if (!ts.isObjectLiteralExpression(object)) fail(`Los args de ${owner} no son un objeto`)
  return [...fieldsOf(object)].map(([name, value]) => ({ name, value }))
}

// Primero los args de la historia y después los del meta que la historia no cambia.
function mergeArgs(ownArgs, sharedArgs) {
  const ownNames = new Set(ownArgs.map((arg) => arg.name))
  return [...ownArgs, ...sharedArgs.filter((arg) => !ownNames.has(arg.name))]
}

// Los textos salen tal cual. Los números y booleanos, entre llaves.
// Las funciones, los objetos y las variables salen como {…}: su forma está en la tabla de props.
function printJsx(component, args) {
  const props = args.map((arg) => printProp(arg.name, unwrap(arg.value)))
  const oneLine = `<${component}${props.map((prop) => ` ${prop}`).join('')} />`
  if (oneLine.length <= 100) return oneLine
  return [`<${component}`, ...props.map((prop) => `  ${prop}`), '/>'].join('\n')
}

function printProp(name, value) {
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
    return value.text.includes('"') ? `${name}={${JSON.stringify(value.text)}}` : `${name}="${value.text}"`
  }
  if (value.kind === ts.SyntaxKind.TrueKeyword) return name
  if (value.kind === ts.SyntaxKind.FalseKeyword) return `${name}={false}`
  if (ts.isNumericLiteral(value) || isNegativeNumber(value)) return `${name}={${value.getText()}}`
  return `${name}={…}`
}

function isNegativeNumber(value) {
  return (
    ts.isPrefixUnaryExpression(value) &&
    value.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(value.operand)
  )
}

function propertyName(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text
  return name.getText()
}

// Los campos de un tipo de objeto. Un método o una firma de índice no cabe en la tabla: se avisa.
function propertiesOf(typeLiteral, typeName) {
  return typeLiteral.members.map((member) => {
    if (!ts.isPropertySignature(member)) {
      fail(`${typeName} tiene un miembro que no es una propiedad (${member.getText()}): la guía solo lee propiedades`)
    }
    return member
  })
}

function typeAliases(files) {
  const aliases = new Map()
  for (const file of files) {
    for (const statement of file.statements) {
      if (ts.isTypeAliasDeclaration(statement)) aliases.set(statement.name.text, statement)
    }
  }
  return aliases
}

// `A & B & { ... }` se lee por partes. Cualquier otro tipo es una sola parte.
function typeParts(type) {
  return ts.isIntersectionTypeNode(type) ? type.types.flatMap(typeParts) : [type]
}

// Un alias de ui/ que es una unión de literales se escribe entero: 'xs' | 'sm' | 'md'.
// El resto sale como está escrito.
function typeText(type, aliases) {
  if (ts.isTypeReferenceNode(type) && !type.typeArguments) {
    const alias = aliases.get(type.typeName.getText())
    if (alias && ts.isUnionTypeNode(alias.type) && alias.type.types.every(ts.isLiteralTypeNode)) {
      return alias.type.getText()
    }
  }
  return type.getText()
}

// Si la prop usa un tipo de objeto de ui/ (PaginationLabels, PaginationState<T>), devuelve sus campos.
// En un tipo genérico, cada parámetro (T) se sustituye por su argumento (PaginationState<unknown>).
function objectShape(type, aliases) {
  if (!ts.isTypeReferenceNode(type)) return null
  const alias = aliases.get(type.typeName.getText())
  if (!alias || !ts.isTypeLiteralNode(alias.type)) return null
  const argumentsByParameter = new Map()
  alias.typeParameters?.forEach((parameter, index) => {
    const argument = type.typeArguments?.[index]
    if (argument) argumentsByParameter.set(parameter.name.text, argument.getText())
  })
  const fields = propertiesOf(alias.type, alias.name.text).map((member) => ({
    name: propertyName(member.name),
    type: replaceWords(typeText(member.type, aliases), argumentsByParameter),
    required: !member.questionToken
  }))
  return { name: alias.name.text, fields }
}

// Cambia cada palabra entera (T) por su texto, sin tocar las que la contienen (Tabla).
function replaceWords(text, replacements) {
  let result = text
  for (const [word, replacement] of replacements) {
    result = result.replace(new RegExp(`\\b${word}\\b`, 'g'), replacement)
  }
  return result
}

// Valores por defecto de la desestructuración: `function Pagination({ size = 'md' })`.
function readDefaults(files, componentName) {
  const defaults = new Map()
  let found = false
  for (const file of files) {
    for (const statement of file.statements) {
      if (!ts.isFunctionDeclaration(statement) || statement.name?.text !== componentName) continue
      found = true
      const pattern = statement.parameters[0]?.name
      if (!pattern || !ts.isObjectBindingPattern(pattern)) return defaults
      for (const element of pattern.elements) {
        if (!element.initializer || element.dotDotDotToken) continue
        defaults.set(propertyName(element.propertyName ?? element.name), literalText(element.initializer))
      }
    }
  }
  if (!found) {
    fail(`ui/src no tiene function ${componentName}(...): la guía lee de ahí los valores por defecto`)
  }
  return defaults
}

// Un valor que no es literal sale como —.
function literalText(value) {
  if (ts.isStringLiteral(value)) return `'${value.text}'`
  if (ts.isNumericLiteral(value) || isNegativeNumber(value)) return value.getText()
  if (value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword) {
    return value.getText()
  }
  return '—'
}

// write-guide.mjs añade al mensaje el fichero de la historia.
function fail(message) {
  throw new Error(message)
}
