import { ListPages, type PaginationState } from 'atempo-ui'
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
      range={t(range, { from: pages.from, to: pages.to, total: pages.total })}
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
