const collections = {
  organizations: ['id', 'name', 'taxId'],
  people: [
    'id',
    'organizationId',
    'identificationDocument',
    'email',
    'firstName',
    'lastName',
    'invitationStatus',
  ],
  courses: [
    'id',
    'organizationId',
    'name',
    'acronym',
    'startAt',
    'endAt',
    'contractAddress',
  ],
  enrollments: ['courseId', 'personId'],
  planningCourses: ['id', 'organizationId', 'name', 'teacherId'],
  sessions: [
    'id',
    'organizationId',
    'courseId',
    'date',
    'startsAt',
    'endsAt',
    'room',
  ],
  planningCourseReceipts: [
    'organizationId',
    'actorId',
    'key',
    'fingerprint',
    'courseId',
  ],
} as const

type Collection = keyof typeof collections
type RecordObject = Record<string, unknown>

const v1Collections = Object.keys(collections).filter(
  (collection) => collection !== 'planningCourseReceipts',
)

function isObject(value: unknown): value is RecordObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isText)
}

function validPlanningTeachers(course: RecordObject): boolean {
  const { teacherId, teacherIds } = course
  if (teacherIds === undefined) return true
  return (
    isStringArray(teacherIds) &&
    teacherIds[0] === teacherId &&
    new Set(teacherIds).size === teacherIds.length
  )
}

function isUtcTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value
}

function validInvitationDelivery(
  delivery: unknown,
  expiresAt: string,
): boolean {
  if (delivery === undefined) return true
  if (!isObject(delivery)) return false
  const { attemptId, status, reservedUntil } = delivery
  if (
    typeof attemptId !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      attemptId,
    )
  )
    return false

  if (status === 'sending') {
    return (
      onlyKeys(delivery, ['attemptId', 'status', 'reservedUntil']) &&
      isUtcTimestamp(reservedUntil) &&
      Date.parse(reservedUntil) < Date.parse(expiresAt)
    )
  }
  return (
    (status === 'sent' || status === 'failed') &&
    onlyKeys(delivery, ['attemptId', 'status'])
  )
}

function validPersonRecord(person: RecordObject): boolean {
  const { invitation, roles } = person
  if (!isStringArray(roles)) return false
  if (invitation === undefined) return true
  if (
    !isObject(invitation) ||
    !onlyKeys(invitation, [
      'tokenDigest',
      'email',
      'role',
      'expiresAt',
      'consumedAt',
      'delivery',
    ])
  ) {
    return false
  }

  const { tokenDigest, email, role, expiresAt, consumedAt, delivery } =
    invitation
  if (
    typeof tokenDigest !== 'string' ||
    tokenDigest.length !== 64 ||
    !/^[a-f0-9]{64}$/.test(tokenDigest) ||
    typeof email !== 'string' ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email !== email.trim().toLowerCase() ||
    (role !== 'student' && role !== 'teacher') ||
    !isUtcTimestamp(expiresAt)
  ) {
    return false
  }
  if (consumedAt === null) {
    return (
      person.invitationStatus === 'pending' &&
      person.email === email &&
      roles.length === 1 &&
      roles[0] === role &&
      validInvitationDelivery(delivery, expiresAt)
    )
  }
  return (
    person.invitationStatus === 'active' &&
    delivery === undefined &&
    isUtcTimestamp(consumedAt) &&
    Date.parse(consumedAt) < Date.parse(expiresAt)
  )
}

function isVersion(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function hasStrings(
  value: unknown,
  fields: readonly string[],
): value is RecordObject {
  return isObject(value) && fields.every((field) => isText(value[field]))
}

function onlyKeys(value: RecordObject, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key))
}

function recordKey(collection: Collection, record: RecordObject): string {
  if (collection === 'enrollments') {
    return JSON.stringify([record.courseId, record.personId])
  }
  if (collection === 'planningCourseReceipts') {
    return JSON.stringify([record.organizationId, record.actorId, record.key])
  }
  return record.id as string
}

function isCollection(name: string): name is Collection {
  return Object.hasOwn(collections, name)
}

function isRecordList(name: string, value: unknown, legacy = false): boolean {
  if (!isCollection(name) || !Array.isArray(value)) return false
  const keys = new Set<string>()
  for (const item of value as unknown[]) {
    if (!hasStrings(item, collections[name])) return false
    if (name === 'people' && !validPersonRecord(item)) return false
    if (
      name === 'planningCourses' &&
      (!isStringArray(item.studentIds) ||
        !validPlanningTeachers(item) ||
        (!legacy && !isVersion(item.version)))
    )
      return false
    if (
      name === 'sessions' &&
      !legacy &&
      item.version !== undefined &&
      !isVersion(item.version)
    )
      return false

    const key = recordKey(name, item)
    if (keys.has(key)) return false
    keys.add(key)
  }
  return true
}

export function isDirectoryV1(state: RecordObject): boolean {
  return (
    state.version === 1 &&
    onlyKeys(state, ['version', ...v1Collections]) &&
    v1Collections.every((name) => isRecordList(name, state[name], true))
  )
}

function isDeletionList(name: string, value: unknown): boolean {
  if (!v1Collections.includes(name)) return false
  if (name !== 'enrollments') return isStringArray(value)
  return (
    Array.isArray(value) &&
    value.every((item: unknown) => hasStrings(item, collections.enrollments))
  )
}

function hasOptionalLists(
  value: unknown,
  validate: (name: string, list: unknown) => boolean,
): boolean {
  return (
    value === undefined ||
    (isObject(value) &&
      Object.entries(value).every(([name, list]) => validate(name, list)))
  )
}

function isParentSelector(name: string, value: unknown): boolean {
  if (
    ['enrollmentsByCourse', 'enrollmentsByPerson', 'sessionsByCourse'].includes(
      name,
    )
  ) {
    return isStringArray(value)
  }
  return (
    name === 'planningStudents' &&
    Array.isArray(value) &&
    value.every((item: unknown) =>
      hasStrings(item, ['organizationId', 'personId']),
    )
  )
}

function isSessionBatch(value: unknown, upserts: unknown): boolean {
  if (value === undefined) return true
  if (
    !hasStrings(value, [
      'organizationId',
      'courseId',
      'startsAt',
      'endsAt',
      'room',
    ]) ||
    !onlyKeys(value, [
      'organizationId',
      'courseId',
      'startsAt',
      'endsAt',
      'room',
      'version',
      'sessions',
    ]) ||
    (value.version !== undefined && !isVersion(value.version)) ||
    !Array.isArray(value.sessions) ||
    value.sessions.length < 1 ||
    value.sessions.length > 366
  )
    return false

  const sessions =
    isObject(upserts) && Array.isArray(upserts.sessions) ? upserts.sessions : []
  const keys = new Set(sessions.map((item: { id: string }) => item.id))
  for (const session of value.sessions as unknown[]) {
    if (
      !hasStrings(session, ['id', 'date']) ||
      !onlyKeys(session, ['id', 'date']) ||
      keys.has(session.id as string)
    )
      return false
    keys.add(session.id as string)
  }
  return true
}

export function isDirectoryChanges(changes: RecordObject): boolean {
  return (
    onlyKeys(changes, [
      'upserts',
      'deletes',
      'deleteByParent',
      'sessionBatch',
    ]) &&
    hasOptionalLists(changes.upserts, isRecordList) &&
    hasOptionalLists(changes.deletes, isDeletionList) &&
    hasOptionalLists(changes.deleteByParent, isParentSelector) &&
    isSessionBatch(changes.sessionBatch, changes.upserts)
  )
}
