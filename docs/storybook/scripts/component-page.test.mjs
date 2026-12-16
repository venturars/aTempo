import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { readComponentProps, readComponentStory, readUiSource } from './component-page.mjs'

function story(body, imports = "import { Pagination } from 'atempo-ui'") {
  return readComponentStory('Example.stories.tsx', `${imports}\n${body}`)
}

function uiSource(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-ui-'))
  const paths = Object.entries(files).map(([name, source]) => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, source)
    return file
  })
  return readUiSource(paths)
}

function assertCompiles(source) {
  const virtualFile = path.resolve('guide-example.test.tsx')
  const options = {
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    noEmit: true,
    skipLibCheck: true,
    strict: true
  }
  const host = ts.createCompilerHost(options)
  const originalRead = host.readFile.bind(host)
  const originalExists = host.fileExists.bind(host)
  host.readFile = (name) => (name === virtualFile ? source : originalRead(name))
  host.fileExists = (name) => name === virtualFile || originalExists(name)
  const program = ts.createProgram([virtualFile], options, host)
  const errors = ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
  assert.deepEqual(errors, [])
}

function renderExample(jsx, bindings) {
  const compiled = ts.transpileModule(`const element = (${jsx})`, {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 }
  }).outputText
  const names = Object.keys(bindings)
  const element = Function('React', ...names, `${compiled}\nreturn element`)(React, ...Object.values(bindings))
  return renderToStaticMarkup(element)
}

describe('readComponentStory', () => {
  it('returns null for a story without component', () => {
    assert.equal(story("const meta = { title: 'Datos/Table' } satisfies Meta"), null)
  })

  it('returns null for a plain story whose meta uses a spread', () => {
    assert.equal(story("const meta = { ...base, title: 'Datos/Table' } satisfies Meta"), null)
  })

  it('returns null when component does not come from atempo-ui', () => {
    const source = "const meta = { title: 'Entrada/Calendar', component: DayPicker } satisfies Meta"
    assert.equal(story(source, "import { DayPicker } from 'react-day-picker'"), null)
  })

  it('uses the local alias in the example and the original component for its props', () => {
    const result = story(
      "const meta = { title: 'N/P', component: P } satisfies Meta\nexport const A = { name: 'Uno', args: { page: 1 } }",
      "import { Pagination as P } from 'atempo-ui'"
    )
    assert.equal(result.component, 'Pagination')
    assert.deepEqual(result.imports, ['Pagination as P'])
    assert.equal(result.examples[0].jsx, '<P page={1} />')
  })

  it('prints story args before the meta args it does not override', () => {
    const result = story(`
const meta = { title: 'N/P', component: Pagination, args: { size: 'md', onPageChange: fn(), labels } } satisfies Meta
export const A = { name: 'Uno', args: { page: -1, size: 'sm', compact: true, wide: false, label: 'Di "hola"' } }`)
    assert.deepEqual(result.examples, [
      {
        name: 'Uno',
        jsx: [
          '<Pagination',
          '  page={-1}',
          '  size="sm"',
          '  compact',
          '  wide={false}',
          '  label={"Di \\"hola\\""}',
          '  onPageChange={…}',
          '  labels={…}',
          '/>'
        ].join('\n')
      }
    ])
  })

  it('leaves out the exports that excludeStories names', () => {
    const result = story(`
const meta = { title: 'N/P', component: Pagination, excludeStories: ['labels'] } satisfies Meta
export const labels = { ...shared }
export const A = { name: 'Uno', args: { page: 1 } }`)
    assert.deepEqual(
      result.examples.map((example) => example.name),
      ['Uno']
    )
  })

  it('keeps only the exports that includeStories matches', () => {
    const result = story(`
const meta = { title: 'N/P', component: Pagination, includeStories: /^[A-Z]/g } satisfies Meta
export const labels = { x: 1 }
export const A = { name: 'Uno', args: { page: 1 } }
export const B = { name: 'Dos', args: { page: 2 } }`)
    assert.deepEqual(
      result.examples.map((example) => example.name),
      ['Uno', 'Dos']
    )
  })

  it('reads the component description from parameters.docs', () => {
    const result = story(`
const meta = {
  title: 'N/P',
  component: Pagination,
  parameters: { docs: { description: { component: 'Va debajo de una lista.' } } }
} satisfies Meta
export const A = { name: 'Uno', args: { page: 1 } }`)
    assert.equal(result.description, 'Va debajo de una lista.')
  })

  it('fails when the meta of a component story uses a spread', () => {
    assert.throws(() => story("const meta = { ...base, title: 'N/P', component: Pagination } satisfies Meta"), /spread/)
  })

  it('fails when a story has no name', () => {
    assert.throws(
      () => story("const meta = { title: 'N/P', component: Pagination } satisfies Meta\nexport const A = { args: {} }"),
      /La historia A no tiene name/
    )
  })

  it('fails when a story has no args', () => {
    assert.throws(
      () =>
        story("const meta = { title: 'N/P', component: Pagination } satisfies Meta\nexport const A = { name: 'Uno' }"),
      /La historia A no tiene args/
    )
  })

  it('fails when the file exports no story', () => {
    assert.throws(
      () => story("const meta = { title: 'N/P', component: Pagination } satisfies Meta"),
      /no exporta ninguna historia/
    )
  })
})

describe('children', () => {
  it('preserves special text when the generated JSX is rendered', () => {
    const texts = ['Guardar {nombre}', 'a < b', '&amp;', '  con espacios  ', 'una\ndos', '"comillas"']
    for (const text of texts) {
      const source = `const meta = { title: 'A/B', component: Pagination } satisfies Meta\nexport const A = { name: 'Uno', args: { children: ${JSON.stringify(text)} } }`
      const { jsx } = story(source).examples[0]
      const compiled = ts.transpileModule(`const element = ${jsx}`, {
        compilerOptions: {
          jsx: ts.JsxEmit.React,
          target: ts.ScriptTarget.ES2022
        }
      }).outputText
      const Pagination = ({ children }) => React.createElement('span', null, children)
      const element = Function('React', 'Pagination', `${compiled}\nreturn element`)(React, Pagination)
      const expected = React.createElement('span', null, text)
      assert.equal(renderToStaticMarkup(element), renderToStaticMarkup(expected), text)
    }
  })

  it('includes the imports used by all examples, including aliased child components', () => {
    const result = story(
      `
const meta = { title: 'A/Group', component: Group } satisfies Meta
export const First = { name: 'Uno', args: { children: <Button>Uno</Button> } }
export const Second = { name: 'Dos', args: { children: <Item><Button>Dos</Button></Item> } }
`,
      "import { ButtonGroup as Group, Button, ButtonGroupItem as Item, Badge } from 'atempo-ui'"
    )
    assert.deepEqual(result.imports, ['ButtonGroup as Group', 'Button', 'ButtonGroupItem as Item'])
    assert.ok(result.examples[1].jsx.includes('<Item>'))
    assert.ok(!result.imports.includes('Badge'))
  })

  it('keeps namespace imports used by child tags or expressions alongside named aliases', () => {
    const result = story(
      `
const meta = { title: 'A/Group', component: Group } satisfies Meta
export const First = { name: 'Etiqueta', args: { children: <UI.Button>Uno</UI.Button> } }
export const Second = { name: 'Expresión', args: { children: <Action className={UI.buttonClassName()}>Dos</Action> } }
`,
      `import { ButtonGroup as Group, Button as Action, type ButtonProps } from 'atempo-ui'
import * as UI from 'atempo-ui'
import type * as OnlyTypes from 'atempo-ui'`
    )

    assert.deepEqual(result.imports, ['ButtonGroup as Group', '* as UI', 'Button as Action'])
    assert.ok(!result.imports.includes('ButtonProps'))
    assert.ok(!result.imports.includes('* as OnlyTypes'))
    const imports =
      "import { ButtonGroup as Group, Button as Action } from 'atempo-ui'\nimport * as UI from 'atempo-ui'"
    assertCompiles(
      `${imports}\n${result.examples.map((item, index) => `const example${index} = (${item.jsx})`).join('\n')}`
    )

    const expressionOnly = story(
      `
const meta = { title: 'A/Group', component: Group } satisfies Meta
export const Example = { name: 'Expresión', args: { children: <span>{UI.buttonClassName()}</span> } }
`,
      "import { ButtonGroup as Group } from 'atempo-ui'\nimport * as UI from 'atempo-ui'"
    )
    assert.deepEqual(expressionOnly.imports, ['ButtonGroup as Group', '* as UI'])
  })

  it('preserves nested multiline literals and significant blank lines when rendered', () => {
    const children = `<>
      <span>{\`primera línea
  segunda \${'anidada'}

  última línea\`}</span>

      <span>{['uno', 'dos'].map((value) => <b key={value}>{value}</b>)}</span>
    </>`
    const result = story(
      `
const meta = { title: 'A/Group', component: Group } satisfies Meta
export const Example = { name: 'Multilínea', args: { children: (${children}) } }
`,
      "import { ButtonGroup as Group } from 'atempo-ui'"
    )
    const render = (jsx) => {
      const compiled = ts.transpileModule(`const element = (${jsx})`, {
        compilerOptions: {
          jsx: ts.JsxEmit.React,
          target: ts.ScriptTarget.ES2022
        }
      }).outputText
      const Group = ({ children }) => React.createElement('div', null, children)
      const element = Function('React', 'Group', `${compiled}\nreturn element`)(React, Group)
      return renderToStaticMarkup(element)
    }

    assert.equal(render(result.examples[0].jsx), render(`<Group>${children}</Group>`))
  })

  it('compiles and renders direct conditional and multiline template children with their imports', () => {
    const condition = 'true ? <UI.Button>Guardar</UI.Button> : <UI.Badge>Otro</UI.Badge>'
    const template = '`Primera línea\n  ${UI.buttonClassName()}\núltima`'
    const result = story(
      `
const meta = { title: 'A/Group', component: Group }
export const Conditional = { name: 'Condición', args: { children: ${condition} } }
export const Template = { name: 'Plantilla', args: { children: ${template} } }
export const Call = { name: 'Llamada', args: { children: UI.buttonClassName() } }
`,
      "import { ButtonGroup as Group } from 'atempo-ui'\nimport * as UI from 'atempo-ui'"
    )
    assert.deepEqual(result.imports, ['ButtonGroup as Group', '* as UI'])
    assertCompiles(
      `import { ButtonGroup as Group } from 'atempo-ui'\nimport * as UI from 'atempo-ui'\n${result.examples.map((item, index) => `const example${index} = (${item.jsx})`).join('\n')}`
    )

    const bindings = {
      Group: ({ children }) => React.createElement('div', null, children),
      UI: {
        Button: ({ children }) => React.createElement('button', null, children),
        Badge: 'span',
        buttonClassName: () => 'btn'
      }
    }
    for (const [index, original] of [condition, template, 'UI.buttonClassName()'].entries()) {
      assert.equal(
        renderExample(result.examples[index].jsx, bindings),
        renderExample(`<Group>{${original}}</Group>`, bindings)
      )
    }
  })

  it('renders empty fragments, initial spaces and single spaces exactly as the story', () => {
    const fragments = ['<> Guardar</>', '<> </>', '<></>']
    const result = story(`
const meta = { title: 'A/P', component: Pagination }
export const Initial = { name: 'Inicial', args: { children: ${fragments[0]} } }
export const Space = { name: 'Espacio', args: { children: ${fragments[1]} } }
export const Empty = { name: 'Vacío', args: { children: ${fragments[2]} } }
`)
    const bindings = {
      Pagination: ({ children }) => React.createElement('span', null, children)
    }
    for (const [index, fragment] of fragments.entries()) {
      assert.equal(
        renderExample(result.examples[index].jsx, bindings),
        renderExample(`<Pagination>${fragment}</Pagination>`, bindings)
      )
    }
    assert.equal(renderExample(result.examples[0].jsx, bindings), '<span> Guardar</span>')
    assert.equal(renderExample(result.examples[1].jsx, bindings), '<span> </span>')
    assert.equal(renderExample(result.examples[2].jsx, bindings), '<span></span>')
  })

  it('does not expose local story references in generated examples', () => {
    const result = readComponentStory(
      'Story.tsx',
      `
import { ButtonGroup as Group } from 'atempo-ui'
import * as UI from 'atempo-ui'
const label = 'Guardar'
const meta = { title: 'A/B', component: Group }
export const Local = { name: 'Local', args: { children: label && <span>{label}</span> } }
export const Imported = { name: 'Importado', args: { children: UI.buttonClassName() } }
`
    )
    assert.equal(result.examples[0].jsx, '<Group children={…} />')
    assert.match(result.examples[1].jsx, /UI\.buttonClassName\(\)/)
    assert.deepEqual(result.imports, ['ButtonGroup as Group', '* as UI'])
  })

  it('keeps standard globals and nested destructuring bindings in self-contained children', () => {
    const simple = `['Uno'].map((label) => <span key={label}>{String(label)}</span>)`
    const nested = `([{ labels: ['Uno'] }, { labels: undefined }] as const).map(({ labels: [label] = ['Dos'] }) => {
      const { display } = { display: globalThis.String(label) }
      return [{ value: display }].map(({ value }) => <UI.Button key={value}>{value}</UI.Button>)
    })`
    const implicit = `['Tres'].map(function () { return <span key="tres">{String(arguments[0])}</span> })`
    const result = story(
      `
const meta = { title: 'A/Group', component: Group }
export const Simple = { name: 'Sencillo', args: { children: ${simple} } }
export const Nested = { name: 'Anidado', args: { children: ${nested} } }
export const Implicit = { name: 'Implícito', args: { children: ${implicit} } }
`,
      `import { ButtonGroup as Group, Badge as display } from 'atempo-ui'
import * as UI from 'atempo-ui'`
    )
    const bindings = {
      Group: ({ children }) => React.createElement('div', null, children),
      UI: { Button: ({ children }) => React.createElement('button', null, children) }
    }
    assert.deepEqual(result.imports, ['ButtonGroup as Group', '* as UI'])
    assertCompiles(
      `import { ButtonGroup as Group } from 'atempo-ui'
import * as UI from 'atempo-ui'
${result.examples.map(({ jsx }, index) => `const example${index} = (${jsx})`).join('\n')}`
    )
    for (const [index, original] of [simple, nested, implicit].entries()) {
      assert.equal(
        renderExample(result.examples[index].jsx, bindings),
        renderExample(`<Group>{${original}}</Group>`, bindings)
      )
    }
  })

  it('preserves and renders children that use a browser global', () => {
    const imports = "import { Button } from 'atempo-ui'"
    const children = "new URLSearchParams('label=Guardar').get('label')"
    const result = story(
      `
const meta = { title: 'A/Button', component: Button }
export const Example = { name: 'Etiqueta', args: { children: ${children} } }
`,
      imports
    )
    const { jsx } = result.examples[0]
    assert.equal(jsx, `<Button>{${children}}</Button>`)
    assertCompiles(`${imports}\nconst example = (${jsx})`)
    assert.equal(renderExample(jsx, { Button: 'button' }), '<button>Guardar</button>')
  })

  it('keeps the placeholder when a story-local value shadows a standard global', () => {
    const result = story(`
const String = (value: string) => value.toUpperCase()
const meta = { title: 'A/Group', component: Pagination }
export const Local = { name: 'Local', args: { children: ['Uno'].map((label) => <span>{String(label)}</span>) } }
`)
    assert.equal(result.examples[0].jsx, '<Pagination children={…} />')
  })

  it('preserves significant fragment boundary spaces across multiple lines', () => {
    const fragments = [
      '<> Hola\n mundo</>',
      '<>Hola\n mundo </>',
      '<> <span>Etiqueta</span>\n</>',
      '<>\n<span>Etiqueta</span> </>',
      '<>\n<> <span>Etiqueta</span>\n</>\n</>'
    ]
    const result = story(
      `
const meta = { title: 'A/B', component: Group }
${fragments.map((fragment, index) => `export const Case${index} = { name: 'Caso ${index}', args: { children: ${fragment} } }`).join('\n')}
`,
      `import { ButtonGroup as Group } from 'atempo-ui'`
    )
    const bindings = {
      Group: ({ children }) => React.createElement('span', null, children)
    }
    for (const [index, fragment] of fragments.entries()) {
      assert.equal(
        renderExample(result.examples[index].jsx, bindings),
        renderExample(`<Group>${fragment}</Group>`, bindings)
      )
    }
  })

  it('keeps colliding exported names as local aliases and imports only used types', () => {
    const result = story(
      `
const meta = { title: 'A/Button', component: Action }
export const Example = { name: 'Uno', args: { children: <Button><UI.Button tone={'primary' as Tone}>Guardar</UI.Button></Button> } }
`,
      `import { Button as Action, Badge as Button, type ButtonTone as Tone, type BadgeSize as Unused } from 'atempo-ui'
import * as UI from 'atempo-ui'`
    )
    assert.equal(result.component, 'Button')
    assert.deepEqual(result.imports, ['Button as Action', 'Badge as Button', '* as UI', 'type ButtonTone as Tone'])
    assertCompiles(
      `import { Button as Action, Badge as Button, type ButtonTone as Tone } from 'atempo-ui'\nimport * as UI from 'atempo-ui'\nconst example = (${result.examples[0].jsx})`
    )
    const bindings = {
      Action: ({ children }) => React.createElement('div', null, children),
      Button: ({ children }) => React.createElement('span', null, children),
      UI: {
        Button: ({ children }) => React.createElement('button', null, children)
      }
    }
    assert.equal(renderExample(result.examples[0].jsx, bindings), '<div><span><button>Guardar</button></span></div>')
  })

  it('typechecks the generated ButtonGroup examples with their imports', () => {
    const file = path.resolve('src/components/ButtonGroup.stories.tsx')
    const result = readComponentStory(file, fs.readFileSync(file, 'utf8'))
    const source = `import { ${result.imports.join(', ')} } from 'atempo-ui'\n${result.examples.map((item, index) => `const example${index} = (${item.jsx})`).join('\n')}`
    assertCompiles(source)
  })

  it('writes a ButtonGroup page whose import and examples compile together', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-output-'))
    try {
      const fixture = path.join(root, 'docs/storybook')
      fs.mkdirSync(fixture, { recursive: true })
      for (const entry of ['scripts', 'src', '.storybook']) {
        fs.cpSync(path.resolve(entry), path.join(fixture, entry), {
          recursive: true
        })
      }
      fs.copyFileSync(path.resolve('package.json'), path.join(fixture, 'package.json'))
      fs.symlinkSync(path.resolve('node_modules'), path.join(fixture, 'node_modules'), 'dir')
      fs.mkdirSync(path.join(root, 'ui'), { recursive: true })
      fs.cpSync(path.resolve('../../ui/src'), path.join(root, 'ui/src'), {
        recursive: true
      })
      execFileSync(process.execPath, [path.join(fixture, 'scripts/write-guide.mjs')])
      const markdown = fs.readFileSync(path.join(root, 'docs/guia/acciones/buttongroup.md'), 'utf8')
      const blocks = [...markdown.matchAll(/```tsx\n([\s\S]*?)\n```/g)].map((match) => match[1])
      assert.equal(blocks.length, 3)
      assertCompiles(
        `${blocks[0]}\n${blocks
          .slice(1)
          .map((jsx, index) => `const example${index} = (${jsx})`)
          .join('\n')}`
      )
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('writes namespace and named imports for a generated page that compiles', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-namespace-'))
    try {
      const fixture = path.join(root, 'docs/storybook')
      fs.mkdirSync(fixture, { recursive: true })
      for (const entry of ['scripts', 'src', '.storybook']) {
        fs.cpSync(path.resolve(entry), path.join(fixture, entry), {
          recursive: true
        })
      }
      fs.copyFileSync(path.resolve('package.json'), path.join(fixture, 'package.json'))
      fs.symlinkSync(path.resolve('node_modules'), path.join(fixture, 'node_modules'), 'dir')
      fs.mkdirSync(path.join(root, 'ui'), { recursive: true })
      fs.cpSync(path.resolve('../../ui/src'), path.join(root, 'ui/src'), {
        recursive: true
      })
      const children = `<>
  <UI.Button>{\`Uno

  Dos \${'tres'}\`}</UI.Button>

  <Action className={UI.buttonClassName()}>Cuatro</Action>
</>`
      fs.writeFileSync(
        path.join(fixture, 'src/components/NamespaceExample.stories.tsx'),
        `
import { ButtonGroup as Group, Button as Action, type ButtonProps } from 'atempo-ui'
import * as UI from 'atempo-ui'
import type * as OnlyTypes from 'atempo-ui'
const meta = { title: 'Pruebas/Namespace', component: Group }
export const Example = { name: 'Ejemplo', args: { children: (${children}) } }
`
      )
      execFileSync(process.execPath, [path.join(fixture, 'scripts/write-guide.mjs')])
      const markdown = fs.readFileSync(path.join(root, 'docs/guia/pruebas/namespace.md'), 'utf8')
      const blocks = [...markdown.matchAll(/```tsx\n([\s\S]*?)\n```/g)].map((match) => match[1])
      assert.equal(blocks.length, 2)
      assert.match(blocks[0], /import \* as UI from 'atempo-ui'/)
      assert.doesNotMatch(blocks[0], /OnlyTypes|ButtonProps/)
      assertCompiles(`${blocks[0]}\nconst example = (${blocks[1]})`)
      const render = (jsx) => {
        const compiled = ts.transpileModule(`const element = (${jsx})`, {
          compilerOptions: {
            jsx: ts.JsxEmit.React,
            target: ts.ScriptTarget.ES2022
          }
        }).outputText
        const Group = ({ children }) => React.createElement('div', null, children)
        const Action = ({ children }) => React.createElement('button', null, children)
        const UI = { Button: Action, buttonClassName: () => 'btn' }
        const element = Function(
          'React',
          'Group',
          'Action',
          'UI',
          `${compiled}\nreturn element`
        )(React, Group, Action, UI)
        return renderToStaticMarkup(element)
      }
      assert.equal(render(blocks[1]), render(`<Group>${children}</Group>`))
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('writes a page whose aliased imports, types, expressions and fragments compile and render together', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-aliases-'))
    try {
      const fixture = path.join(root, 'docs/storybook')
      fs.mkdirSync(fixture, { recursive: true })
      for (const entry of ['scripts', 'src', '.storybook']) {
        fs.cpSync(path.resolve(entry), path.join(fixture, entry), {
          recursive: true
        })
      }
      fs.copyFileSync(path.resolve('package.json'), path.join(fixture, 'package.json'))
      fs.symlinkSync(path.resolve('node_modules'), path.join(fixture, 'node_modules'), 'dir')
      fs.mkdirSync(path.join(root, 'ui'), { recursive: true })
      fs.cpSync(path.resolve('../../ui/src'), path.join(root, 'ui/src'), {
        recursive: true
      })

      const condition = "true ? <Button>Hola</Button> : <UI.Button tone={'primary' as Tone}>Otro</UI.Button>"
      const template = '`Primera línea\n  ${UI.buttonClassName()}\núltima`'
      fs.writeFileSync(
        path.join(fixture, 'src/components/AliasedExample.stories.tsx'),
        `
import { Button as Action, Badge as Button, type ButtonTone as Tone, type BadgeSize as Unused } from 'atempo-ui'
import * as UI from 'atempo-ui'
const meta = { title: 'Pruebas/Aliased', component: Action }
export const Conditional = { name: 'Condición', args: { children: ${condition} } }
export const Template = { name: 'Plantilla', args: { children: ${template} } }
export const Initial = { name: 'Inicial', args: { children: <> Guardar</> } }
export const Space = { name: 'Espacio', args: { children: <> </> } }
`
      )
      execFileSync(process.execPath, [path.join(fixture, 'scripts/write-guide.mjs')])
      const markdown = fs.readFileSync(path.join(root, 'docs/guia/pruebas/aliased.md'), 'utf8')
      const blocks = [...markdown.matchAll(/```tsx\n([\s\S]*?)\n```/g)].map((match) => match[1])
      assert.equal(blocks.length, 5)
      assert.match(blocks[0], /Button as Action/)
      assert.match(blocks[0], /Badge as Button/)
      assert.match(blocks[0], /type ButtonTone as Tone/)
      assert.match(blocks[0], /import \* as UI from 'atempo-ui'/)
      assert.doesNotMatch(blocks[0], /Unused|BadgeSize/)
      assert.match(markdown, /\| `shape` \|/)
      assertCompiles(
        `${blocks[0]}\n${blocks
          .slice(1)
          .map((jsx, index) => `const example${index} = (${jsx})`)
          .join('\n')}`
      )

      const bindings = {
        Action: ({ children }) => React.createElement('div', null, children),
        Button: ({ children }) => React.createElement('span', null, children),
        UI: {
          Button: ({ children }) => React.createElement('button', null, children),
          buttonClassName: () => 'btn'
        }
      }
      const originals = [
        `<Action>{${condition}}</Action>`,
        `<Action>{${template}}</Action>`,
        '<Action><> Guardar</></Action>',
        '<Action><> </></Action>'
      ]
      for (const [index, original] of originals.entries()) {
        assert.equal(renderExample(blocks[index + 1], bindings), renderExample(original, bindings))
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('prints text children inside the tag', () => {
    const result = story(
      "const meta = { title: 'A/B', component: Pagination } satisfies Meta\nexport const A = { name: 'Uno', args: { children: 'Guardar', size: 'sm' } }"
    )
    assert.equal(result.examples[0].jsx, '<Pagination size="sm">Guardar</Pagination>')
  })

  it('prints JSX children as written, one per line', () => {
    const result = story(
      `const meta = { title: 'A/B', component: Pagination } satisfies Meta
export const A = {
  name: 'Uno',
  args: {
    'aria-label': 'Idioma',
    children: (
      <>
        <Button>Español</Button>
        <Button tone="primary">English</Button>
      </>
    )
  }
}`,
      "import { Pagination, Button } from 'atempo-ui'"
    )
    assert.equal(
      result.examples[0].jsx,
      [
        '<Pagination aria-label="Idioma">',
        '  <Button>Español</Button>',
        '  <Button tone="primary">English</Button>',
        '</Pagination>'
      ].join('\n')
    )
  })

  it('preserves a fragment containing one space', () => {
    const result = story(
      "const meta = { title: 'A/B', component: Pagination } satisfies Meta\nexport const A = { name: 'Uno', args: { children: <> </> } }"
    )
    assert.equal(result.examples[0].jsx, '<Pagination><> </></Pagination>')
  })

  it('splits a self-closing tag that only fits without its closing', () => {
    const value = 'x'.repeat(78)
    const result = story(
      `const meta = { title: 'A/B', component: Pagination } satisfies Meta\nexport const A = { name: 'Uno', args: { label: '${value}' } }`
    )
    const oneLine = `<Pagination label="${value}" />`
    assert.equal(oneLine.length, 101)
    assert.equal(result.examples[0].jsx, ['<Pagination', `  label="${value}"`, '/>'].join('\n'))
  })

  it('keeps other children as {…}', () => {
    const result = story(
      "const meta = { title: 'A/B', component: Pagination } satisfies Meta\nexport const A = { name: 'Uno', args: { children: items } }"
    )
    assert.equal(result.examples[0].jsx, '<Pagination children={…} />')
  })
})

describe('readComponentProps', () => {
  const pagination = `
export type PaginationSize = 'xs' | 'sm' | 'md'
export type PaginationLabels = { navigation: string; page: (page: number) => string }
export type PaginationState<T> = { items: T[]; setPage: (page: number) => void }
export type PaginationProps = ComponentProps<'nav'> & {
  page: number
  size?: PaginationSize
  labels: PaginationLabels
  pages?: PaginationState<Table>
}
export function Pagination({ size = 'md', className = baseClass, page }: PaginationProps) {}`

  it('reads props, defaults, other parts and object shapes', () => {
    const result = readComponentProps(uiSource({ 'Pagination.tsx': pagination }), 'Pagination')
    assert.deepEqual(result.props, [
      { name: 'page', type: 'number', required: true, fallback: null },
      {
        name: 'size',
        type: "'xs' | 'sm' | 'md'",
        required: false,
        fallback: "'md'"
      },
      {
        name: 'labels',
        type: 'PaginationLabels',
        required: true,
        fallback: null
      },
      {
        name: 'pages',
        type: 'PaginationState<Table>',
        required: false,
        fallback: null
      }
    ])
    assert.deepEqual(result.otherParts, ["ComponentProps<'nav'>"])
    assert.deepEqual(result.otherDefaults, [{ name: 'className', fallback: 'baseClass' }])
    assert.deepEqual(result.shapes, [
      {
        name: 'PaginationLabels',
        fields: [
          { name: 'navigation', type: 'string', required: true },
          { name: 'page', type: '(page: number) => string', required: true }
        ]
      },
      {
        name: 'PaginationState',
        fields: [
          { name: 'items', type: 'Table[]', required: true },
          { name: 'setPage', type: '(page: number) => void', required: true }
        ]
      }
    ])
  })

  it('reads own props from a local object type and names the element of as', () => {
    const files = uiSource({
      'Button.tsx': `
export type ButtonSize = 'sm' | 'md'
export type ButtonLook = { variant?: 'solid' | 'soft'; size?: ButtonSize }
export type ButtonProps<T extends ElementType = 'button'> = ButtonLook & AsProps<T, ButtonLook>
export function Button({ variant = 'solid', size = 'md' }: ButtonProps) {}`
    })
    const result = readComponentProps(files, 'Button')
    assert.deepEqual(result.props, [
      {
        name: 'variant',
        type: "'solid' | 'soft'",
        required: false,
        fallback: "'solid'"
      },
      { name: 'size', type: "'sm' | 'md'", required: false, fallback: "'md'" }
    ])
    assert.deepEqual(result.otherParts, ["AsProps<'button', ButtonLook>"])
  })

  it('fails when ui/src does not define the props type', () => {
    assert.throws(
      () => readComponentProps(uiSource({ 'Other.tsx': 'export function Other() {}' }), 'Pagination'),
      /no define el tipo PaginationProps/
    )
  })

  it('fails when a type the props use is declared twice', () => {
    const files = uiSource({
      'Pagination.tsx': pagination,
      'Other.tsx': 'type PaginationLabels = { other: string }'
    })
    assert.throws(() => readComponentProps(files, 'Pagination'), /define el tipo PaginationLabels más de una vez/)
  })

  it('fails when the props type has a member that is not a property', () => {
    const files = uiSource({
      'Pagination.tsx': 'export type PaginationProps = { go(): void }\nexport function Pagination() {}'
    })
    assert.throws(() => readComponentProps(files, 'Pagination'), /no es una propiedad/)
  })

  it('fails when ui/src has no function for the component', () => {
    const files = uiSource({
      'Pagination.tsx': 'export type PaginationProps = { page: number }'
    })
    assert.throws(() => readComponentProps(files, 'Pagination'), /no tiene function Pagination/)
  })
})
