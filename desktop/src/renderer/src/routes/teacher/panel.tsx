import { createFileRoute } from '@tanstack/react-router'
import { TeacherPanel } from '../../panel/TeacherPanel'

export const Route = createFileRoute('/teacher/panel')({ component: TeacherPanel })
