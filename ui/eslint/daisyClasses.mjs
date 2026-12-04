// Clases de daisyUI que las pantallas ya no escriben: tienen su componente en atempo-ui.
// desktop/ y web/ añaden esta regla a su ESLint. Cada familia que se migra se suma aquí.
// Mira cadenas, no sigue variables: `const box = 'alert w-full'` con className={box} pasa.
// Y una cadena con btn-… o badge-… que no es una clase (data-testid="btn-save") falla.

const message =
  'Usa el componente de atempo-ui (Button, ButtonGroup, Badge, Alert, Spinner o TextLink) ' +
  'o buttonClassName/textLinkClassName para el Link del router, no la clase de daisyUI.'

// Clases que no son palabras de uso diario: se prohíben en cualquier cadena,
// también en las tablas de clases como marks.ts.
const classAnywhere =
  '(^|\\s)(btn|badge|join-item|(btn|badge|alert|loading|link)-[a-z0-9-]+)(\\s|$)'

// alert, loading, link y join solos son también valores de role o de estado ('loading'),
// así que solo se prohíben dentro de className.
const wordInClassName = '(^|\\s)(alert|loading|link|join)(\\s|$)'

export const daisyClassRules = {
  files: ['src/**/*.{ts,tsx}'],
  rules: {
    'no-restricted-syntax': [
      'error',
      { selector: `Literal[value=/${classAnywhere}/]`, message },
      { selector: `TemplateElement[value.raw=/${classAnywhere}/]`, message },
      {
        selector: `JSXAttribute[name.name='className'] Literal[value=/${wordInClassName}/]`,
        message
      },
      {
        selector: `JSXAttribute[name.name='className'] TemplateElement[value.raw=/${wordInClassName}/]`,
        message
      }
    ]
  }
}
