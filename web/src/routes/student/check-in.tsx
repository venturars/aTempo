import { createFileRoute } from '@tanstack/react-router'
import { CheckInScreen } from '../../student/checkIn/CheckInScreen'

export const Route = createFileRoute('/student/check-in')({
  validateSearch: (search: Record<string, unknown>): { code: string; session_id?: string } => ({
    code:
      typeof search.code === 'string' || typeof search.code === 'number' ? String(search.code) : '',
    session_id:
      search.session_id === undefined
        ? undefined
        : typeof search.session_id === 'string'
          ? search.session_id
          : ''
  }),
  component: CheckInRoute
})

function CheckInRoute(): React.JSX.Element | null {
  const { code, session_id } = Route.useSearch()
  return <CheckInScreen code={code} sessionId={session_id} />
}
