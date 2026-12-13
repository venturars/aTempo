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

pnpm copia el paquete al instalar: tras cambiar `ui/`, vuelve a instalar la app que lo usa (`pnpm install` en `desktop/` o en `web/`, o `docker compose run --rm storybook pnpm install`) para que vea el cambio.

## Componentes

Los componentes no traen textos: `labels` es obligatoria y la app pasa los suyos, en su idioma. La guía visual (`docs/guia`) enseña el uso y las props de cada uno.

- `Pagination`: `page` (empieza en 1), `pageCount`, `onPageChange` y `labels` (textos del `nav`, anterior, siguiente y cada página). Opcionales: `siblings` (vecinas de la página actual, 1 por defecto), `size` (`xs`, `sm` o `md`) y `className`. Con una página o ninguna no pinta nada.
- `usePagination(items, pageSize)`: devuelve `page`, `pageCount`, `items` de la página, `from`, `to`, `total` y `setPage`.
- `ListPages`: debajo de una lista, el rango («1–10 de 45 cursos») a la izquierda y `Pagination` a la derecha. Recibe `pages` (lo que devuelve `usePagination`), `range` (el texto del rango) y `labels`, y opcionalmente `className`. Con una página no pinta nada.
- `PasswordInput`: un campo de contraseña con un botón de ojo que la enseña y la oculta. Recibe `labels` (`show` y `hide`) y los atributos de `input`, menos `type`. `className` va al contenedor (`input w-full` por defecto). Al enviar el formulario la contraseña vuelve a ocultarse.
- `pageItems(page, pageCount, siblings)`: los botones de página, con `'gap'` en los huecos.

## Comprobaciones

Desde la raíz, en el volumen Linux del paquete:

```sh
docker compose run --rm ui pnpm typecheck
docker compose run --rm ui pnpm lint
docker compose run --rm ui pnpm test
```
