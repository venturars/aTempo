# Guía visual

Tailwind y daisyUI, con los temas `atempo-oscuro` y `atempo-claro`.

Storybook, en esta carpeta, es la fuente de verdad visual. El markdown de `docs/guia/` sale de aquí y no se versiona. Los componentes y las hojas de estilo compartidos viven en el paquete `atempo-ui` ([`ui/`](../../ui/README.md)), que usan `desktop/`, `web/` y Storybook. Las pantallas usan las clases de Tailwind y daisyUI.

## Abrir

Desde la raíz, con Docker:

```sh
docker compose up storybook
```

El servicio comprueba la copia de `atempo-ui` en el volumen de dependencias y la actualiza si difiere de `ui/`. Guarda el bloqueo y la marca de instalación en el volumen de pnpm, así que puede servir Storybook con el checkout montado en solo lectura. Storybook queda en <http://localhost:6006>. Para pararlo, `Ctrl+C` o `docker compose stop storybook`.

Para montar el checkout en solo lectura, prepara antes el directorio vacío `docs/storybook/node_modules` para que Docker pueda montar ahí el volumen.

O en tu ordenador, desde la raíz:

```sh
node scripts/start-atempo.mjs --prepare-dependencies storybook
pnpm --dir docs/storybook storybook
```

Abre en el tema `atempo-oscuro`. La barra de Storybook cambia a `atempo-claro`.

## Markdown

Cada cambio en esta carpeta o en `ui/src/styles` obliga a regenerar el markdown, que queda en [docs/guia](../guia/README.md). Sin ello se queda desfasado. Desde la raíz:

```sh
docker compose run --rm storybook pnpm guide
docker compose run --rm storybook pnpm guide:check
```

En tu ordenador, desde esta carpeta, son `pnpm guide` y `pnpm guide:check`. `guide:check` comprueba que `docs/guia/` sigue igual que Storybook. No se edita esa carpeta a mano.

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

`pnpm guide` escribe un bloque `tsx` por historia, con los `args` de la historia y después los del `meta`. Los textos salen como texto o como expresión de cadena cuando hace falta para conservar su valor; en las demás props, las funciones y los objetos salen como `{…}`. Un texto o JSX en `children` sale dentro de la etiqueta: `<Button tone="primary">Guardar</Button>`. La guía conserva las condiciones, llamadas, plantillas y expresiones binarias representables de `children`, así como los espacios significativos de los fragmentos. Los hijos multilínea se conservan sin reindentarlos cuando cambiaría su contenido. Las importaciones incluyen los valores y tipos de `atempo-ui` usados en los ejemplos y sus hijos, con sus alias y espacios de nombres. Debajo va la tabla de props, que sale del tipo `<Componente>Props` de `ui/src`: sus campos propios, los de un tipo de objeto de `ui/src` que forme parte de él (como `ButtonLook` en `ButtonLook & AsProps<T, ButtonLook>`), y la forma de los tipos de objeto que usan (por ejemplo, `PaginationLabels`). Un parámetro de tipo se escribe con su valor por defecto: `AsProps<'button', ButtonLook>`.

Si el `meta` trae `parameters.docs.description.component`, ese texto va en la página, antes de los ejemplos. Sirve para lo que la tabla de props no dice, como que `className` de `PasswordInput` va al contenedor.

Si `children` usa una referencia local que no está disponible en el ejemplo, la guía muestra `children={…}`. Sustituye el marcador por un valor adecuado antes de usar el ejemplo.

Solo cuenta como historia de componente la que importa `component` de `atempo-ui`. Las exportaciones que quita `excludeStories` (o que no recoge `includeStories`) no salen en la guía.

`pnpm guide` falla si una historia de componente no tiene `name` o `args`, si su `meta` usa `...`, o si `ui/src` no define `<Componente>Props` o define dos veces un tipo que usan sus props.

Las demás historias salen como HTML, una sección por cada `Section` de su `Frame`. Una sección que solo tiene componentes importados de un paquete, como `DayPicker`, sale como bloque `tsx` con el código tal cual. `pnpm guide` falla si una sección pinta un componente definido en la propia historia o mezcla componentes con HTML.

`pnpm test` prueba el lector de historias de componente (`scripts/component-page.mjs`), también los casos en que tiene que fallar.
