import { create } from 'zustand'
import { ApiError } from '../api/contract'
import type { TextKey } from '../lang/messages'
import { listStatsCourses, type CourseStats, type StatsCourse } from './courseStats'
import { getCourseStats, listTeacherSessions } from './courseStatsApi'
import { errorMessage, usePanelStore } from './panelStore'

export type CourseStatsLoad = 'loading' | 'ready' | 'empty' | 'failed' | 'signedOut'

type CourseStatsState = {
  load: CourseStatsLoad
  error: TextKey | null
  courses: StatsCourse[]
  courseId: string | null
  stats: CourseStats | null
  loadStats: () => Promise<void>
  selectCourse: (courseId: string) => Promise<void>
  reset: () => void
}

const initialState = {
  load: 'loading' as CourseStatsLoad,
  error: null,
  courses: [],
  courseId: null,
  stats: null
}

// Los datos solo viven en memoria.
export const useCourseStatsStore = create<CourseStatsState>()((set, get) => {
  // Cancelar la lectura anterior hace que su respuesta se descarte.
  let reading = new AbortController()

  async function loadStats(): Promise<void> {
    reading.abort()
    reading = new AbortController()
    const { signal } = reading
    set({ load: 'loading', error: null, stats: null })
    try {
      const sessions = await listTeacherSessions({ signal })
      if (signal.aborted) return
      const courses = listStatsCourses(sessions)
      const courseId = courses.find(({ id }) => id === get().courseId)?.id ?? courses[0]?.id ?? null
      const previousCourseId = get().courseId
      if (previousCourseId !== null && previousCourseId !== courseId) {
        usePanelStore.getState().clearStatsSelection()
      }
      set({ courses, courseId })
      if (courseId === null) {
        set({ load: 'empty' })
        return
      }
      const stats = await getCourseStats(courseId, sessions, { signal })
      if (signal.aborted) return
      set({ load: 'ready', stats })
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') {
        set({ load: 'signedOut' })
      } else {
        set({ load: 'failed', error: errorMessage(error) })
      }
    }
  }

  return {
    ...initialState,
    loadStats,
    selectCourse: (courseId) => {
      usePanelStore.getState().clearStatsSelection()
      set({ courseId })
      return loadStats()
    },
    reset: () => {
      reading.abort()
      // La selección de la demo se conserva: solo se borra si había un curso del servidor.
      if (get().courseId !== null) {
        usePanelStore.getState().clearStatsSelection()
      }
      set(initialState)
    }
  }
})
