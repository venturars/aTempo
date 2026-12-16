import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const examples = [
  { code: '<button data-testid="btn-save" />', forbidden: false },
  { code: '<button data-testid={"btn-save"} />', forbidden: false },
  { code: '<button data-testid={`btn-save`} />', forbidden: false },
  {
    code: '<button data-testid={busy ? "btn-save" : "btn-cancel"} />',
    forbidden: false
  },
  {
    code: '<div data-item={<button className="btn-primary" />} />',
    forbidden: true
  },
  {
    code: '<div className={<button data-testid={busy ? "btn-save" : "btn-cancel"} />} />',
    forbidden: false
  },
  { code: '<div role="alert" />', forbidden: false },
  { code: 'const status = "loading"', forbidden: false },
  { code: 'const operation = "join"', forbidden: false },
  { code: 'const orientation = "join-vertical"', forbidden: false },
  { code: '<button className="btn btn-primary" />', forbidden: true },
  { code: '<div className="join-vertical" />', forbidden: true },
  { code: '<div className="join-horizontal" />', forbidden: true },
  { code: '<div className={`join-vertical`} />', forbidden: true },
  { code: '<div className={`join-horizontal`} />', forbidden: true },
  { code: '<div className={`gap-2\\njoin-vertical`} />', forbidden: true },
  { code: '<div className={`gap-2\\tjoin-horizontal`} />', forbidden: true },
  { code: '<div className={`gap-2\\u0020join-vertical`} />', forbidden: true },
  { code: '<div className={`gap-2\\nbtn-primary`} />', forbidden: true },
  { code: '<div data-testid={`gap-2\\nbtn-save`} />', forbidden: false },
  { code: '<div data-state={`gap-2\\njoin-vertical`} />', forbidden: false },
  { code: 'const operation = `gap-2\\njoin`', forbidden: false },
  { code: '<div className="join" />', forbidden: true },
  { code: '<div className="join-item" />', forbidden: true },
  {
    code: '<div className={status === "loading" ? "opacity-50" : "opacity-100"} />',
    forbidden: false
  },
  {
    code: '<div className={status !== "loading" && "opacity-50"} />',
    forbidden: false
  },
  {
    code: '<div className={status === `loading` ? "opacity-50" : "opacity-100"} />',
    forbidden: false
  },
  {
    code: '<div className={`${status === "loading" ? "opacity-50" : "opacity-100"}`} />',
    forbidden: false
  },
  {
    code: '<div className={status === "loading" ? "loading" : "opacity-100"} />',
    forbidden: true
  },
  {
    code: '<div className={status === "ready" ? "opacity-50" : "loading"} />',
    forbidden: true
  },
  {
    code: '<div className={`${status === "loading" ? "badge" : "opacity-100"}`} />',
    forbidden: true
  },
  {
    code: '<div className={status === "loading" && "btn-primary"} />',
    forbidden: true
  },
  {
    code: 'const classes = { active: "badge badge-success" }',
    forbidden: true
  },
  { code: 'const classes = `btn-primary text-sm`', forbidden: true },
  { code: '<div className="other-class" />', forbidden: false }
]

for (const app of ['web', 'desktop']) {
  test(`la regla de clases distingue atributos y clases en ${app}`, async () => {
    const cwd = join(root, app)
    const require = createRequire(join(cwd, 'package.json'))
    const { ESLint } = require('eslint')
    const eslint = new ESLint({
      cwd,
      ruleFilter: ({ ruleId }) => ruleId === 'atempo-ui/no-daisy-classes'
    })
    const filePath = join(cwd, 'src', 'daisy-classes-test.tsx')

    for (const { code, forbidden } of examples) {
      const [result] = await eslint.lintText(code, { filePath })
      const parseErrors = result.messages.filter((message) => message.fatal)
      assert.deepEqual(parseErrors, [], `${app}: ${code}`)
      const violations = result.messages.filter((message) => message.ruleId === 'atempo-ui/no-daisy-classes')
      assert.equal(violations.length > 0, forbidden, `${app}: ${code}`)
    }
  })
}
