# Guía visual

Tailwind y daisyUI, con los temas `atempo-oscuro` y `atempo-claro`.

Storybook es la fuente de verdad. El markdown de `docs/guia/` sale de aquí y no se versiona.

## Abrir

Desde esta carpeta:

```sh
pnpm storybook
```

Abre en `atempo-oscuro`. La barra cambia a `atempo-claro`.

## Markdown

Cada cambio en esta carpeta obliga a regenerar el markdown:

```sh
pnpm guide
```

`pnpm guide:check` comprueba que `docs/guia/` sigue igual que Storybook. No se edita esa carpeta a mano.

## Historias de componente

Un componente de `atempo-ui` tiene su propia historia. El `meta` declara `component`, y cada historia exportada lleva `name` (el título del ejemplo, en español) y `args` (sus props):

```tsx
const meta = {
  title: 'Navegación/Pagination',
  component: Pagination,
  args: { onPageChange: fn(), labels }
} satisfies Meta<typeof Pagination>

export const ManyPages: Story = {
  name: 'Muchas páginas, con huecos',
  args: { page: 10, pageCount: 20 }
}
```

`pnpm guide` escribe un bloque `tsx` por historia, con los `args` de la historia y después los del `meta`. Los textos salen tal cual; las funciones y los objetos, como `{…}`. Un texto o JSX en `children` sale dentro de la etiqueta: `<Button tone="primary">Guardar</Button>`. Debajo va la tabla de props, que sale del tipo `<Componente>Props` de `ui/src`: sus campos propios, los de un tipo de objeto de `ui/src` que forme parte de él (como `ButtonLook` en `ButtonLook & AsProps<T, ButtonLook>`), y la forma de los tipos de objeto que usan (por ejemplo, `PaginationLabels`). Un parámetro de tipo se escribe con su valor por defecto: `AsProps<'button', ButtonLook>`.

Si el `meta` trae `parameters.docs.description.component`, ese texto va en la página, antes de los ejemplos. Sirve para lo que la tabla de props no dice, como que `className` de `PasswordInput` va al contenedor.

Solo cuenta como historia de componente la que importa `component` de `atempo-ui`. Las exportaciones que quita `excludeStories` (o que no recoge `includeStories`) no salen en la guía.

`pnpm guide` falla si una historia de componente no tiene `name` o `args`, si su `meta` usa `...`, o si `ui/src` no define `<Componente>Props` o define dos veces un tipo que usan sus props.

Las demás historias salen como HTML, una sección por cada `Section` de su `Frame`. Una sección que solo tiene componentes importados de un paquete, como `DayPicker`, sale como bloque `tsx` con el código tal cual. `pnpm guide` falla si una sección pinta un componente definido en la propia historia o mezcla componentes con HTML.

`pnpm test` prueba el lector de historias de componente (`scripts/component-page.mjs`), también los casos en que tiene que fallar.
