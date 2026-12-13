import { createFileRoute } from '@tanstack/react-router'
import { NextClassScreen } from '../../student/next-class/NextClassScreen'

export const Route = createFileRoute('/student/next-class')({
  component: NextClassScreen
})
