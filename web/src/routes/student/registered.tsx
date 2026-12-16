import { createFileRoute } from '@tanstack/react-router'
import { RegisteredScreen } from '../../student/registered/RegisteredScreen'

export const Route = createFileRoute('/student/registered')({
  validateSearch: (search: Record<string, unknown>): { session_id?: string } => ({
    session_id:
      typeof search.session_id === 'string' && search.session_id.length <= 120
        ? search.session_id
        : undefined
  }),
  component: RegisteredRoute
})

function RegisteredRoute(): React.JSX.Element {
  const { session_id } = Route.useSearch()
  return <RegisteredScreen sessionId={session_id} />
}
