import type { ContractAddress } from '../domain/contract-address'
import type { Course } from '../domain/course'
import type { CourseRepository } from '../domain/course-repository'
import type { EnrollmentRepository } from '../domain/enrollment-repository'
import type { Uuid } from '../domain/scalars'
import {
  scheduledSessionSlot,
  type ScheduledSession,
  type ScheduledSessionBatch,
  type ScheduledSessionCourse,
  type ScheduledSessionDetails,
} from '../domain/scheduled-session'
import type { ScheduledSessionRepository } from '../domain/scheduled-session-repository'
import type { NonEmptyText } from '../domain/text'
import { AppError } from '../shared/app-error'
import { err, ok, type Result } from '../shared/result'

function organizationAcronymKey(
  organizationId: Uuid,
  acronym: NonEmptyText,
): string {
  return `${organizationId}\t${acronym}`
}

export class InMemoryCourseRepository
  implements CourseRepository, EnrollmentRepository, ScheduledSessionRepository
{
  private readonly courses = new Map<Uuid, Course>()
  private readonly byOrgAcronym = new Map<string, Uuid>()
  private readonly byContractAddress = new Map<string, Uuid>()
  private readonly byCourse = new Map<Uuid, Set<Uuid>>()
  private readonly byPerson = new Map<Uuid, Set<Uuid>>()
  private readonly scheduledByCourse = new Map<
    Uuid,
    Map<Uuid, ScheduledSession>
  >()

  async findById(courseId: Uuid): Promise<Course | null> {
    return this.courses.get(courseId) ?? null
  }

  async findByOrganizationAndAcronym(
    organizationId: Uuid,
    acronym: NonEmptyText,
  ): Promise<Course | null> {
    const id = this.byOrgAcronym.get(
      organizationAcronymKey(organizationId, acronym),
    )
    return id ? (this.courses.get(id) ?? null) : null
  }

  async findByContractAddress(
    contractAddress: ContractAddress,
  ): Promise<Course | null> {
    const id = this.byContractAddress.get(contractAddress.toLowerCase())
    return id ? (this.courses.get(id) ?? null) : null
  }

  async listByOrganization(organizationId: Uuid): Promise<Course[]> {
    return [...this.courses.values()]
      .filter((course) => course.organizationId === organizationId)
      .sort((a, b) => a.id.localeCompare(b.id))
  }

  async create(
    course: Course,
    personIds?: readonly Uuid[],
  ): Promise<Result<Course>> {
    const existingId = this.byOrgAcronym.get(
      organizationAcronymKey(course.organizationId, course.acronym),
    )
    const existing =
      existingId === undefined ? undefined : this.courses.get(existingId)
    if (
      existing &&
      personIds !== undefined &&
      this.isRetriedCreation(existing, course, personIds)
    ) {
      return ok(existing)
    }

    return this.saveCourse(course, personIds)
  }

  async modify(
    previous: Course,
    course: Course,
    personIds?: readonly Uuid[],
  ): Promise<Result<Course>> {
    const current = this.courses.get(course.id)
    if (!current) return err(new AppError('NOT_FOUND', 'El curso no existe.'))
    if (current !== previous) {
      return err(
        new AppError(
          'CONFLICT',
          'El curso ha cambiado. Vuelve a cargar los datos.',
        ),
      )
    }

    return this.saveCourse(course, personIds)
  }

  private isRetriedCreation(
    existing: Course,
    candidate: Course,
    personIds: readonly Uuid[],
  ): boolean {
    const enrolled = this.byCourse.get(existing.id)
    return (
      existing.name === candidate.name &&
      existing.startAt === candidate.startAt &&
      existing.endAt === candidate.endAt &&
      existing.contractAddress.toLowerCase() ===
        candidate.contractAddress.toLowerCase() &&
      (enrolled?.size ?? 0) === personIds.length &&
      personIds.every((id) => enrolled?.has(id))
    )
  }

  private saveCourse(
    course: Course,
    personIds?: readonly Uuid[],
  ): Result<Course> {
    const key = organizationAcronymKey(course.organizationId, course.acronym)
    const address = course.contractAddress.toLowerCase()
    const acronymOwner = this.byOrgAcronym.get(key)
    if (acronymOwner && acronymOwner !== course.id) {
      return err(
        new AppError(
          'CONFLICT',
          'Ya existe un curso con esas siglas en la organización.',
        ),
      )
    }
    const contractOwner = this.byContractAddress.get(address)
    if (contractOwner && contractOwner !== course.id) {
      return err(
        new AppError('CONFLICT', 'La dirección del contrato ya está en uso.'),
      )
    }

    const previous = this.courses.get(course.id)
    if (previous) this.removeCourseKeys(previous)
    this.courses.set(course.id, course)
    this.byOrgAcronym.set(key, course.id)
    this.byContractAddress.set(address, course.id)
    if (personIds !== undefined) {
      this.clearCourseEnrollments(course.id)
      for (const id of personIds) this.addEnrollment(id, course.id)
    }
    return ok(course)
  }

  async remove(courseId: Uuid): Promise<void> {
    const previous = this.courses.get(courseId)
    if (!previous) return
    this.courses.delete(courseId)
    this.removeCourseKeys(previous)
    this.clearCourseEnrollments(courseId)
    this.scheduledByCourse.delete(courseId)
  }

  private removeCourseKeys(course: Course): void {
    this.byOrgAcronym.delete(
      organizationAcronymKey(course.organizationId, course.acronym),
    )
    this.byContractAddress.delete(course.contractAddress.toLowerCase())
  }

  async enroll(personId: Uuid, courseId: Uuid): Promise<void> {
    this.addEnrollment(personId, courseId)
  }

  private addEnrollment(personId: Uuid, courseId: Uuid): void {
    this.addToIndex(this.byCourse, courseId, personId)
    this.addToIndex(this.byPerson, personId, courseId)
  }

  async unenroll(personId: Uuid, courseId: Uuid): Promise<boolean> {
    return this.removeEnrollment(personId, courseId)
  }

  private removeEnrollment(personId: Uuid, courseId: Uuid): boolean {
    if (!this.byCourse.get(courseId)?.has(personId)) return false
    this.removeFromIndex(this.byCourse, courseId, personId)
    this.removeFromIndex(this.byPerson, personId, courseId)
    return true
  }

  async listPersonIdsByCourse(courseId: Uuid): Promise<Uuid[]> {
    return [...(this.byCourse.get(courseId) ?? [])].sort()
  }

  async listCourseIdsByPerson(personId: Uuid): Promise<Uuid[]> {
    return [...(this.byPerson.get(personId) ?? [])].sort()
  }

  async deleteAllForPerson(personId: Uuid): Promise<void> {
    for (const courseId of this.byPerson.get(personId) ?? []) {
      this.removeEnrollment(personId, courseId)
    }
  }

  private clearCourseEnrollments(courseId: Uuid): void {
    for (const personId of this.byCourse.get(courseId) ?? []) {
      this.removeEnrollment(personId, courseId)
    }
  }

  async hasEnrollment(personId: Uuid, courseId: Uuid): Promise<boolean> {
    return this.byCourse.get(courseId)?.has(personId) ?? false
  }

  async listScheduledSessions(
    course: ScheduledSessionCourse,
  ): Promise<Result<ScheduledSession[]>> {
    const sessions = this.courseSessions(course)
    if (!sessions.ok) return sessions
    return ok(
      [...sessions.value.values()].sort((first, second) =>
        scheduledSessionSlot(first).localeCompare(scheduledSessionSlot(second)),
      ),
    )
  }

  async createScheduledSession(
    session: ScheduledSession,
  ): Promise<Result<ScheduledSession>> {
    const sessions = this.courseSessions(session)
    if (!sessions.ok) return sessions

    const existing = this.findScheduledSessionBySlot(sessions.value, session)
    if (existing) {
      if (existing.room === session.room) return ok(existing)
      return this.scheduledSessionConflict()
    }

    sessions.value.set(session.id, session)
    return ok(session)
  }

  async createScheduledSessionBatch(
    course: ScheduledSessionCourse,
    candidates: readonly ScheduledSession[],
  ): Promise<Result<ScheduledSessionBatch>> {
    const sessions = this.courseSessions(course)
    if (!sessions.ok) return sessions

    const occupied = new Set(
      [...sessions.value.values()].map(scheduledSessionSlot),
    )
    const created = candidates.filter(
      (session) => !occupied.has(scheduledSessionSlot(session)),
    )
    for (const session of created) sessions.value.set(session.id, session)

    return ok({
      sessions: created,
      candidateCount: candidates.length,
      skippedCount: candidates.length - created.length,
    })
  }

  async modifyScheduledSession(
    course: ScheduledSessionCourse,
    sessionId: Uuid,
    details: ScheduledSessionDetails,
  ): Promise<Result<ScheduledSession>> {
    const sessions = this.courseSessions(course)
    if (!sessions.ok) return sessions

    const previous = sessions.value.get(sessionId)
    if (!previous)
      return err(new AppError('NOT_FOUND', 'La sesión programada no existe.'))

    const existing = this.findScheduledSessionBySlot(sessions.value, details)
    if (existing && existing.id !== sessionId)
      return this.scheduledSessionConflict()

    const session = { ...previous, ...details }
    sessions.value.set(sessionId, session)
    return ok(session)
  }

  async removeScheduledSession(
    course: ScheduledSessionCourse,
    sessionId: Uuid,
  ): Promise<Result<void>> {
    const sessions = this.courseSessions(course)
    if (!sessions.ok) return sessions
    if (!sessions.value.delete(sessionId)) {
      return err(new AppError('NOT_FOUND', 'La sesión programada no existe.'))
    }
    return ok(undefined)
  }

  private courseSessions(
    course: ScheduledSessionCourse,
  ): Result<Map<Uuid, ScheduledSession>> {
    const current = this.courses.get(course.courseId)
    if (!current || current.organizationId !== course.organizationId) {
      return err(new AppError('NOT_FOUND', 'El curso no existe.'))
    }

    let sessions = this.scheduledByCourse.get(course.courseId)
    if (!sessions) {
      sessions = new Map()
      this.scheduledByCourse.set(course.courseId, sessions)
    }
    return ok(sessions)
  }

  private findScheduledSessionBySlot(
    sessions: Map<Uuid, ScheduledSession>,
    details: ScheduledSessionDetails,
  ): ScheduledSession | undefined {
    const slot = scheduledSessionSlot(details)
    for (const session of sessions.values()) {
      if (scheduledSessionSlot(session) === slot) return session
    }
    return undefined
  }

  private scheduledSessionConflict(): Result<never> {
    return err(
      new AppError(
        'CONFLICT',
        'Ya hay una sesión programada para ese horario.',
      ),
    )
  }

  private addToIndex(
    index: Map<Uuid, Set<Uuid>>,
    key: Uuid,
    value: Uuid,
  ): void {
    const set = index.get(key)
    if (set) set.add(value)
    else index.set(key, new Set([value]))
  }

  private removeFromIndex(
    index: Map<Uuid, Set<Uuid>>,
    key: Uuid,
    value: Uuid,
  ): void {
    const set = index.get(key)
    if (!set) return
    set.delete(value)
    if (set.size === 0) index.delete(key)
  }
}
