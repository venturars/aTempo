import { classNames } from '../classNames'
import { Pagination, type PaginationLabels } from './Pagination'
import type { PaginationState } from './usePagination'

export type ListPagesProps = {
  pages: PaginationState<unknown>
  range: string
  labels: PaginationLabels
  className?: string
}

export function ListPages({
  pages,
  range,
  labels,
  className
}: ListPagesProps): React.JSX.Element | null {
  if (pages.pageCount <= 1) {
    return null
  }
  const layout = classNames('flex flex-wrap items-center justify-between gap-3', className)

  return (
    <div className={layout}>
      <p className="text-sm tabular-nums text-base-content/60">{range}</p>
      <Pagination
        page={pages.page}
        pageCount={pages.pageCount}
        onPageChange={pages.setPage}
        size="sm"
        labels={labels}
      />
    </div>
  )
}
