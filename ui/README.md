# atempo-ui

Componentes de interfaz y estilos compartidos de aTempo (tokens, temas, fuentes y reglas de los controles). Los usan `desktop/`, `web/` y Storybook. La fuente de verdad visual es Storybook, en [`docs/storybook/`](../docs/storybook/README.md).

El paquete publica su código TypeScript (`src/index.ts`) sin compilar. `react` es `peerDependency`: la app pone su React y lo compila con su Vite y su `tsc`.

## Usarlo en una app

1. Añade la dependencia: `"atempo-ui": "file:../ui"` (desde `docs/storybook/`, `file:../../ui`) y ejecuta `pnpm install`.
2. En el CSS de entrada de la app, después de Tailwind y daisyUI, importa las dos hojas en este orden y añade `@source` de `ui/src`, para que Tailwind genere las clases del paquete. Las rutas son relativas a ese CSS; estas son las de `web/src/styles/app.css`:

   ```css
   @import 'tailwindcss';
   @plugin "daisyui" {
     themes: false;
   }
   @import '../../../ui/src/styles/tokens.css';
   @import '../../../ui/src/styles/components.css';
   @source '../../../ui/src';
   ```

   Las hojas se importan por ruta relativa, no por el nombre del paquete: así un cambio en `ui/src/styles` llega a la app sin reinstalar.

3. Impórtalo:

```tsx
import { Pagination, usePagination, type PaginationLabels } from 'atempo-ui'

const labels: PaginationLabels = {
  navigation: 'Páginas de sesiones',
  previous: 'Página anterior',
  next: 'Página siguiente',
  page: (page) => `Página ${page}`
}

function SessionList({ sessions }: { sessions: Session[] }) {
  const sessionsPage = usePagination(sessions, 10)
  return (
    <>
      <SessionTable rows={sessionsPage.items} />
      <Pagination
        page={sessionsPage.page}
        pageCount={sessionsPage.pageCount}
        onPageChange={sessionsPage.setPage}
        labels={labels}
        size="sm"
      />
    </>
  )
}
```

pnpm copia el paquete al instalar. `pnpm run atempo` comprueba las copias de `desktop/` y `web/` y actualiza las que difieran de `ui/`. `sh scripts/deploy.sh` hace la misma comprobación para la web antes de compilarla, y `docker compose up storybook` prepara la copia de Storybook en su volumen antes de arrancar. Si queda un bloqueo tras un fallo de instalación, sigue los [pasos de recuperación](../README.md#arranque-rápido-con-auth0). Para otros flujos, tras cambiar `ui/`, actualiza la copia ejecutando `pnpm install --frozen-lockfile --force` en la app que la usa.

## Componentes

Los componentes no traen textos: `labels` es obligatoria y la app pasa los suyos, en su idioma. La guía visual (`docs/guia`) enseña el uso y las props de cada uno.

- `Pagination`: `page` (empieza en 1), `pageCount`, `onPageChange` y `labels` (textos del `nav`, anterior, siguiente y cada página). Opcionales: `siblings` (vecinas de la página actual, 1 por defecto), `size` (`xs`, `sm` o `md`) y `className`. Con una página o ninguna no pinta nada.
- `usePagination(items, pageSize)`: devuelve `page`, `pageCount`, `items` de la página, `from`, `to`, `total` y `setPage`.
- `ListPages`: debajo de una lista, el rango («1–10 de 45 cursos») a la izquierda y `Pagination` a la derecha. Recibe `pages` (lo que devuelve `usePagination`), `range` (el texto del rango) y `labels`, y opcionalmente `className`. Con una página no pinta nada.
- `PasswordInput`: un campo de contraseña con un botón de ojo que la enseña y la oculta. Recibe `labels` (`show` y `hide`) y los atributos de `input`, menos `type`. `className` va al contenedor (`input w-full` por defecto). Al enviar el formulario la contraseña vuelve a ocultarse.
- `pageItems(page, pageCount, siblings)`: los botones de página, con `'gap'` en los huecos.
- `Button`: `variant` (`solid`, `soft` o `ghost`), `tone` (`primary`, `success`, `warning` o `error`; sin él, el gris), `size` (`xs`, `sm`, `md` o `lg`), `shape` (`square` o `circle`) y `active`, que marca el botón pulsado de un grupo. No pone `type`: dentro de un formulario envía, como un `<button>`.
- `buttonClassName(look, className)`: las clases de `Button`, más las de colocación, para el `Link` del router. `<Button as={Link}>` pierde los tipos de las rutas.
- `ButtonGroup`: botones pegados (`join`). Cada `Button` de dentro se marca solo; `ButtonGroupItem` marca otra pieza, como un campo, y lo que lleva dentro ya no cuenta como parte del grupo.
- `Badge`: `variant` (`solid`, `soft` o `ghost`), `tone` (`neutral`, `info`, `success`, `warning` o `error`; sin él, el gris) y `size` (`sm` o `md`).
- `Alert`: `variant` (`solid` o `soft`) y `tone` (`info`, `success`, `warning` o `error`). El `role` lo pone quien lo usa.
- `Spinner`: `size` (`md` o `lg`) y `label`, que da nombre accesible a la raíz y aparece como texto oculto para el lector de pantalla. Sin `label`, el spinner es decorativo.
- `TextLink` y `textLinkClassName(look, className)`: enlace dentro de un texto, con `tone="primary"` y `hover` (subrayado solo al pasar).

`Button`, `Badge`, `Alert` y `TextLink` aceptan `as` para pintar otro elemento (`span`, `p`, `a`, `label`) y pasan sus atributos y su `ref`. `className` añade clases de colocación.

## Lint de las apps

`eslint/daisyClasses.mjs` es la regla que `desktop/` y `web/` añaden a su ESLint: prohíbe en sus pantallas las clases de daisyUI que ya tienen componente aquí. Cuando una familia nueva entra en el paquete, sus clases se suman a esa regla.

La regla mira cadenas y no sigue variables. Las palabras solas `alert`, `loading`, `link` y `join`, y las variantes `join-…`, solo cuentan dentro de `className`, así que `const box = 'alert w-full'` usado luego en `className={box}` no falla. Los operandos de comparación dentro de `className` no cuentan como clases; las ramas que sí aportan clases siguen sujetas a la regla. Los valores literales directos de otros atributos JSX tampoco cuentan como clases: por ejemplo, `data-testid="btn-save"` está permitido.

## Comprobaciones

Desde la raíz, en el volumen Linux del paquete:

```sh
docker compose run --rm ui pnpm typecheck
docker compose run --rm ui pnpm lint
docker compose run --rm ui pnpm test
```
