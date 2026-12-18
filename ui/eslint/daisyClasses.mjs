const message =
  'Usa el componente de atempo-ui (Button, ButtonGroup, Badge, Alert, Spinner o TextLink) ' +
  'o buttonClassName/textLinkClassName para el Link del router, no la clase de daisyUI.'

const classAnywhere = /(^|\s)(btn|badge|join-item|(btn|badge|alert|loading|link)-[a-z0-9-]+)(\s|$)/
const wordInClassName = /(^|\s)(alert|loading|link|join(-[a-z0-9-]+)?)(\s|$)/
const comparisons = new Set(['==', '===', '!=', '!==', '<', '>', '<=', '>=', 'in', 'instanceof'])

function attributeContext(node) {
  let comparison = false
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'BinaryExpression' && comparisons.has(parent.operator)) comparison = true
    if (parent.type === 'JSXAttribute') return { name: parent.name.name, comparison }
    if (parent.type === 'JSXElement' || parent.type === 'JSXFragment') break
  }
  return { name: null, comparison: false }
}

const rule = {
  create(context) {
    function check(node, value) {
      if (typeof value !== 'string') return
      const { name, comparison } = attributeContext(node)
      if (name && name !== 'className') return
      if (name === 'className' && comparison) return
      if (classAnywhere.test(value) || (name === 'className' && wordInClassName.test(value))) {
        context.report({ node, message })
      }
    }
    return {
      Literal(node) {
        check(node, node.value)
      },
      TemplateElement(node) {
        check(node, node.value.cooked)
      }
    }
  }
}

export const daisyClassRules = {
  files: ['src/**/*.{ts,tsx}'],
  plugins: { 'atempo-ui': { rules: { 'no-daisy-classes': rule } } },
  rules: { 'atempo-ui/no-daisy-classes': 'error' }
}
