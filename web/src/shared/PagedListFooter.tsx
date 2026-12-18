import { ListPages, type PaginationState } from 'atempo-ui'
import { formatNumber } from '../lang/format'
import type { TextKey } from '../lang/messages'
import { useText } from '../lang/useText'

export function PagedListFooter({
  pages,
  range,
  navigation,
  className
}: {
  pages: PaginationState<unknown>
  range: TextKey
  navigation: TextKey
  className?: string
}): React.JSX.Element {
  const t = useText()
  return (
    <ListPages
      pages={pages}
      range={t(range, {
        from: formatNumber(pages.from),
        to: formatNumber(pages.to),
        total: formatNumber(pages.total)
      })}
      labels={{
        navigation: t(navigation),
        previous: t('common.pagination.previous'),
        next: t('common.pagination.next'),
        page: (page) => t('common.pagination.page', { page })
      }}
      className={className}
    />
  )
}
