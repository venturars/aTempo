import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

export function readComponentStory(file, source) {
  if (!/\bcomponent\s*:/.test(source)) return null
  const story = parseFile(file, source)
  const metaObject = findMeta(story)
  if (!metaObject || !hasField(metaObject, 'component')) return null
  const meta = fieldsOf(metaObject)
  const component = meta.get('component')
  if (!ts.isIdentifier(component)) fail('component tiene que ser el nombre del componente')
  const componentName = atempoUiName(story, component.text)
  if (!componentName) return null

  const title = meta.get('title')
  if (!title || !ts.isStringLiteral(title)) fail('La historia no tiene título')

  const importedComponents = atempoUiImports(story)
  const usedImports = new Set([importedComponents.get(component.text)])
  const sharedArgs = readArgs(meta.get('args'), 'meta') ?? []
  let program
  const examples = findStories(story, storyFilter(meta)).map((entry) => {
    const name = entry.fields.get('name')
    if (!name || !ts.isStringLiteral(name)) fail(`La historia ${entry.exportName} no tiene name`)
    const ownArgs = readArgs(entry.fields.get('args'), entry.exportName)
    if (!ownArgs) fail(`La historia ${entry.exportName} no tiene args`)
    const args = mergeArgs(ownArgs, sharedArgs)
    const children = args.find((arg) => arg.name === 'children')
    const value = children && unwrap(children.value)
    let content = value ? childrenText(value) : null
    if (content !== null && !ts.isStringLiteral(value) && !ts.isNoSubstitutionTemplateLiteral(value)) {
      program ??= createStoryProgram(story)
      const references = expressionImports(value, program, importedComponents)
      if (references) {
        for (const [name, typePosition] of references) {
          addUsedImport(importedComponents.get(name), usedImports, typePosition)
        }
      } else {
        content = null
      }
    }
    return { name: name.text, jsx: printJsx(component.text, args, content) }
  })
  if (examples.length === 0) fail('La historia de componente no exporta ninguna historia')

  return {
    title: title.text,
    component: componentName,
    imports: [...usedImports],
    description: readDescription(meta),
    examples
  }
}

function createStoryProgram(story) {
  const options = {
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.Preserve,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: [],
    noResolve: true
  }
  const host = ts.createCompilerHost(options)
  const getSourceFile = host.getSourceFile
  const storyPath = path.resolve(story.fileName)
  host.getSourceFile = (file, ...args) => (path.resolve(file) === storyPath ? story : getSourceFile(file, ...args))
  return ts.createProgram([storyPath], options, host)
}

function isReference(node) {
  const parent = node.parent
  if (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node) ||
    (ts.isJsxAttribute(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isBindingElement(parent) && parent.propertyName === node) ||
    (ts.isTypeReferenceNode(parent) && parent.typeName === node && node.text === 'const')
  ) {
    return false
  }
  const intrinsicTag =
    (ts.isJsxOpeningElement(parent) || ts.isJsxClosingElement(parent) || ts.isJsxSelfClosingElement(parent)) &&
    parent.tagName === node &&
    /^[a-z]/.test(node.text)
  return !intrinsicTag
}

function declaredWithin(declaration, expression) {
  for (let node = declaration; node; node = node.parent) {
    if (node === expression) return true
  }
  return false
}

function expressionImports(expression, program, imports) {
  const checker = program.getTypeChecker()
  const references = new Map()
  let unavailable = false

  function visit(node, inType = false) {
    if (unavailable) return
    const typePosition = inType || ts.isTypeNode(node)
    if (ts.isIdentifier(node) && isReference(node)) {
      const symbol = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node)
      const declarations = symbol?.declarations ?? []
      // El comprobador resuelve las declaraciones locales antes que los globales de las bibliotecas estándar.
      const available =
        declarations.some((declaration) =>
          declaredWithin(declaration, expression) || program.isSourceFileDefaultLibrary(declaration.getSourceFile())
        ) || (declarations.length === 0 && ['arguments', 'globalThis', 'undefined'].includes(symbol?.name))
      if (!available) {
        if (
          imports.has(node.text) &&
          declarations.some((declaration) => ts.isImportSpecifier(declaration) || ts.isNamespaceImport(declaration))
        ) {
          // Si también aparece como valor, el import no puede ser solo de tipo.
          references.set(node.text, (references.get(node.text) ?? true) && typePosition)
        } else {
          unavailable = true
        }
      }
    }
    ts.forEachChild(node, (child) => visit(child, typePosition))
  }

  visit(expression)
  return unavailable ? null : references
}

function readDescription(meta) {
  let node = meta.get('parameters')
  for (const field of ['docs', 'description', 'component']) {
    if (!node) return null
    const object = unwrap(node)
    if (!ts.isObjectLiteralExpression(object)) fail(`parameters tiene que ser un objeto para leer ${field}`)
    node = fieldsOf(object).get(field)
  }
  if (!node) return null
  const text = unwrap(node)
  if (!ts.isStringLiteral(text) && !ts.isNoSubstitutionTemplateLiteral(text)) {
    fail('parameters.docs.description.component tiene que ser un texto')
  }
  return text.text
}

export function readUiSource(uiFiles) {
  const files = uiFiles.map((file) => parseFile(file, fs.readFileSync(file, 'utf8')))
  return { files, aliases: typeAliases(files) }
}

export function readComponentProps({ files, aliases }, componentName) {
  const propsName = `${componentName}Props`
  const propsType = aliasNamed(aliases, propsName)
  if (!propsType) fail(`ui/src no define el tipo ${propsName}`)

  const typeDefaults = typeParameterDefaults(propsType)
  const ownMembers = []
  const otherParts = []
  for (const part of typeParts(propsType.type)) {
    const own = ownObjectType(part, aliases, propsName)
    if (own) ownMembers.push(...propertiesOf(own.literal, own.name))
    else otherParts.push(replaceWords(part.getText(), typeDefaults))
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

  const ownNames = new Set(props.map((prop) => prop.name))
  const otherDefaults = [...defaults]
    .filter(([name]) => !ownNames.has(name))
    .map(([name, fallback]) => ({ name, fallback }))

  return { props, otherParts, otherDefaults, shapes }
}

function parseFile(file, source) {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
}

function findMeta(story) {
  for (const statement of story.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (declaration.name.getText() !== 'meta' || !declaration.initializer) continue
      const object = unwrap(declaration.initializer)
      if (ts.isObjectLiteralExpression(object)) return object
    }
  }
  return null
}

function hasField(object, name) {
  return object.properties.some(
    (property) =>
      (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
      propertyName(property.name) === name
  )
}

function atempoUiName(story, localName) {
  for (const statement of story.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== 'atempo-ui') continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    const element = bindings.elements.find((item) => item.name.text === localName)
    if (element) return (element.propertyName ?? element.name).text
  }
  return null
}

function atempoUiImports(story) {
  const imports = new Map()
  for (const statement of story.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== 'atempo-ui') continue
    const typeOnly = statement.importClause?.isTypeOnly
    const bindings = statement.importClause?.namedBindings
    if (!bindings) continue
    if (ts.isNamespaceImport(bindings)) {
      imports.set(bindings.name.text, `${typeOnly ? 'type ' : ''}* as ${bindings.name.text}`)
      continue
    }
    if (!ts.isNamedImports(bindings)) continue
    for (const item of bindings.elements) {
      const local = item.name.text
      const original = (item.propertyName ?? item.name).text
      const named = local === original ? original : `${original} as ${local}`
      imports.set(local, `${typeOnly || item.isTypeOnly ? 'type ' : ''}${named}`)
    }
  }
  return imports
}

function addUsedImport(importText, used, typePosition) {
  if (importText.startsWith('type ')) {
    used.add(importText)
  } else if (typePosition) {
    if (!used.has(importText)) used.add(`type ${importText}`)
  } else {
    used.delete(`type ${importText}`)
    used.add(importText)
  }
}

function storyFilter(meta) {
  const include = readStoryNames(meta.get('includeStories'), 'includeStories')
  const exclude = readStoryNames(meta.get('excludeStories'), 'excludeStories')
  return (exportName) => (!include || include(exportName)) && !(exclude && exclude(exportName))
}

function readStoryNames(node, field) {
  if (!node) return null
  const value = unwrap(node)
  if (ts.isArrayLiteralExpression(value)) {
    const names = value.elements.map((element) => {
      if (!ts.isStringLiteral(element)) fail(`${field} solo puede tener textos o ser una expresión regular`)
      return element.text
    })
    return (exportName) => names.includes(exportName)
  }
  if (ts.isRegularExpressionLiteral(value)) {
    const text = value.text
    const end = text.lastIndexOf('/')
    const pattern = new RegExp(text.slice(1, end), text.slice(end + 1).replace(/[gy]/g, ''))
    return (exportName) => pattern.test(exportName)
  }
  fail(`${field} solo puede tener textos o ser una expresión regular`)
}

function findStories(story, isStory) {
  const stories = []
  for (const statement of story.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const exported = statement.modifiers?.some((item) => item.kind === ts.SyntaxKind.ExportKeyword)
    if (!exported) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!isStory(declaration.name.getText())) continue
      const object = declaration.initializer && unwrap(declaration.initializer)
      if (!object || !ts.isObjectLiteralExpression(object)) continue
      stories.push({
        exportName: declaration.name.getText(),
        fields: fieldsOf(object)
      })
    }
  }
  return stories
}

function unwrap(node) {
  let current = node
  while (ts.isSatisfiesExpression(current) || ts.isAsExpression(current) || ts.isParenthesizedExpression(current)) {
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

function mergeArgs(ownArgs, sharedArgs) {
  const ownNames = new Set(ownArgs.map((arg) => arg.name))
  return [...ownArgs, ...sharedArgs.filter((arg) => !ownNames.has(arg.name))]
}

function printJsx(component, args, content) {
  const childrenArg = args.find((arg) => arg.name === 'children')
  const childrenValue = childrenArg ? unwrap(childrenArg.value) : null
  const propArgs = content === null ? args : args.filter((arg) => arg !== childrenArg)
  const props = propArgs.map((arg) => printProp(arg.name, unwrap(arg.value)))
  const oneLineProps = props.map((prop) => ` ${prop}`).join('')
  // Sin children la etiqueta se cierra con ` />`; con children, con `>`.
  const closing = content === null ? ' />' : '>'
  const fitsOneLine = `<${component}${oneLineProps}${closing}`.length <= 100
  const openTag = fitsOneLine
    ? `<${component}${oneLineProps}`
    : [`<${component}`, ...props.map((prop) => `  ${prop}`)].join('\n')

  if (content === null) return fitsOneLine ? `${openTag} />` : `${openTag}\n/>`
  const oneLine = `${openTag}>${content}</${component}>`
  if (fitsOneLine && !content.includes('\n') && oneLine.length <= 100) return oneLine
  // El espacio que se añade al indentar forma parte de los literales multilínea.
  if (childrenValue && (!isJsx(childrenValue) || preserveChildrenSource(childrenValue)))
    return `${openTag}>${content}</${component}>`
  const body = content.split('\n').map((line) => `  ${line}`)
  return [fitsOneLine ? `${openTag}>` : `${openTag}\n>`, ...body, `</${component}>`].join('\n')
}

// Un texto o JSX en `children` se escribe dentro de la etiqueta: <Button>Guardar</Button>.
function childrenText(value) {
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
    const text = value.text
    return text === '' || /[{}<>&\r\n\t]/.test(text) || text.trim() !== text ? `{${JSON.stringify(text)}}` : text
  }
  if (ts.isJsxFragment(value)) {
    if (preserveChildrenSource(value)) return value.getText()
    const text = dedent(value.children.map((child) => child.getFullText()).join(''))
    return text || value.getText()
  }
  if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value)) return value.getText()
  if (
    ts.isConditionalExpression(value) ||
    ts.isTemplateExpression(value) ||
    ts.isCallExpression(value) ||
    ts.isBinaryExpression(value)
  ) {
    return `{${value.getText()}}`
  }
  return null
}

function isJsx(node) {
  return ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)
}

function fragmentHasSignificantWhitespace(fragment) {
  const first = fragment.children[0]
  const last = fragment.children.at(-1)
  return (
    (first && ts.isJsxText(first) && /^[ \t]+(?:\S|$)/.test(first.text)) ||
    (last && ts.isJsxText(last) && /(?:\S|^)[ \t]+$/.test(last.text))
  )
}

// Los hijos con expresiones multilínea o líneas vacías se conservan sin reindentar.
function preserveChildrenSource(node) {
  if (!ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node) && !ts.isJsxFragment(node)) return false
  let preserve = false
  function visit(child) {
    if (ts.isJsxFragment(child) && fragmentHasSignificantWhitespace(child)) preserve = true
    if (ts.isJsxExpression(child) && /[\r\n]/.test(child.getText())) preserve = true
    if (ts.isStringLiteral(child) && /[\r\n]/.test(child.getText())) preserve = true
    if (ts.isJsxText(child) && /\r?\n[\t ]*\r?\n/.test(child.getFullText())) preserve = true
    if (!preserve) ts.forEachChild(child, visit)
  }
  visit(node)
  return preserve
}

function dedent(text) {
  const lines = text.split('\n').filter((line) => line.trim() !== '')
  if (lines.length === 0) return ''
  const indent = Math.min(...lines.map((line) => line.match(/^ */)[0].length))
  return lines.map((line) => line.slice(indent)).join('\n')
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

function propertiesOf(typeLiteral, typeName) {
  return typeLiteral.members.map((member) => {
    if (!ts.isPropertySignature(member)) {
      fail(`${typeName} tiene un miembro que no es una propiedad (${member.getText()}): la guía solo lee propiedades`)
    }
    return member
  })
}

// Las props propias son un objeto escrito ahí mismo o un tipo de objeto de ui/src sin argumentos,
// como ButtonLook en `ButtonLook & AsProps<T, ButtonLook>`.
function ownObjectType(part, aliases, propsName) {
  if (ts.isTypeLiteralNode(part)) return { literal: part, name: propsName }
  if (!ts.isTypeReferenceNode(part) || part.typeArguments) return null
  const alias = aliasNamed(aliases, part.typeName.getText())
  if (!alias || !ts.isTypeLiteralNode(alias.type)) return null
  return { literal: alias.type, name: alias.name.text }
}

// `ButtonProps<T extends ElementType = 'button'>`: T se escribe como 'button' en la guía.
function typeParameterDefaults(alias) {
  const defaults = new Map()
  for (const parameter of alias.typeParameters ?? []) {
    if (parameter.default) defaults.set(parameter.name.text, parameter.default.getText())
  }
  return defaults
}

function typeAliases(files) {
  const aliases = new Map()
  for (const file of files) {
    for (const statement of file.statements) {
      if (!ts.isTypeAliasDeclaration(statement)) continue
      const name = statement.name.text
      aliases.set(name, [...(aliases.get(name) ?? []), statement])
    }
  }
  return aliases
}

function aliasNamed(aliases, name) {
  const found = aliases.get(name)
  if (!found) return null
  if (found.length > 1) {
    const files = found.map((alias) => alias.getSourceFile().fileName).join(', ')
    fail(`ui/src define el tipo ${name} más de una vez (${files}): cambia uno de los nombres`)
  }
  return found[0]
}

function typeParts(type) {
  return ts.isIntersectionTypeNode(type) ? type.types.flatMap(typeParts) : [type]
}

function typeText(type, aliases) {
  if (ts.isTypeReferenceNode(type) && !type.typeArguments) {
    const alias = aliasNamed(aliases, type.typeName.getText())
    if (alias && ts.isUnionTypeNode(alias.type) && alias.type.types.every(ts.isLiteralTypeNode)) {
      return alias.type.getText()
    }
  }
  return type.getText()
}

function objectShape(type, aliases) {
  if (!ts.isTypeReferenceNode(type)) return null
  const alias = aliasNamed(aliases, type.typeName.getText())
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

function replaceWords(text, replacements) {
  let result = text
  for (const [word, replacement] of replacements) {
    result = result.replace(new RegExp(`\\b${word}\\b`, 'g'), replacement)
  }
  return result
}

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
        defaults.set(propertyName(element.propertyName ?? element.name), element.initializer.getText())
      }
    }
  }
  if (!found) {
    fail(`ui/src no tiene function ${componentName}(...): la guía lee de ahí los valores por defecto`)
  }
  return defaults
}

function fail(message) {
  throw new Error(message)
}
