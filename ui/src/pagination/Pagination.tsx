import { Button } from '../button/Button'
import { ButtonGroup } from '../button/ButtonGroup'
import { clampPage, pageItems } from './pageItems'

export type PaginationLabels = {
  navigation: string
  previous: string
  next: string
  page: (page: number) => string
}

export const defaultPaginationLabels: PaginationLabels = {
  navigation: 'Paginación',
  previous: 'Página anterior',
  next: 'Página siguiente',
  page: (page) => `Página ${page}`
}

export type PaginationSize = 'xs' | 'sm' | 'md'

export type PaginationProps = {
  page: number
  pageCount: number
  onPageChange: (page: number) => void
  siblings?: number
  size?: PaginationSize
  labels?: Partial<PaginationLabels>
  className?: string
}

export function Pagination({
  page,
  pageCount,
  onPageChange,
  siblings = 1,
  size = 'md',
  labels,
  className
}: PaginationProps): React.JSX.Element | null {
  if (pageCount <= 1) {
    return null
  }
  const current = clampPage(page, pageCount)
  const text = { ...defaultPaginationLabels, ...labels }

  return (
    <nav aria-label={text.navigation} className={className}>
      <ButtonGroup>
        <Button
          type="button"
          size={size}
          aria-label={text.previous}
          disabled={current === 1}
          onClick={() => onPageChange(current - 1)}
        >
          «
        </Button>
        {pageItems(current, pageCount, siblings).map((item, index) =>
          item === 'gap' ? (
            <Button
              as="span"
              key={`gap-${index}`}
              size={size}
              className="pointer-events-none text-base-content/50"
              aria-hidden="true"
            >
              …
            </Button>
          ) : (
            <Button
              key={item}
              type="button"
              size={size}
              tone={item === current ? 'primary' : undefined}
              aria-label={text.page(item)}
              aria-current={item === current ? 'page' : undefined}
              onClick={() => onPageChange(item)}
            >
              {item}
            </Button>
          )
        )}
        <Button
          type="button"
          size={size}
          aria-label={text.next}
          disabled={current === pageCount}
          onClick={() => onPageChange(current + 1)}
        >
          »
        </Button>
      </ButtonGroup>
    </nav>
  )
}
