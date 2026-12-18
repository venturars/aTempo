export { createActivateVerifiedPerson } from './application/activate-verified-person'
export type {
  ActivateVerifiedPersonDeps,
  ActivateVerifiedPersonInput,
  ActivateVerifiedPersonValue,
} from './application/activate-verified-person'
export { activatePendingPerson } from './domain/pending-person-activation'
export { createAfterAuth } from './application/after-auth'
export type {
  AfterAuthDeps,
  AfterAuthInput,
  AfterAuthValue,
} from './application/after-auth'
export { createCreateOrganization } from './application/create-organization'
export type {
  CreateOrganizationDeps,
  CreateOrganizationInput,
  CreateOrganizationValue,
} from './application/create-organization'
export { createCreateCourse } from './application/create-course'
export type {
  CreateCourseDeps,
  CreateCourseInput,
} from './application/create-course'
export { createGetCourse } from './application/get-course'
export type { GetCourseDeps, GetCourseInput } from './application/get-course'
export { createModifyCourse } from './application/modify-course'
export type {
  ModifyCourseDeps,
  ModifyCourseInput,
} from './application/modify-course'
export { createRemoveCourse } from './application/remove-course'
export type {
  RemoveCourseDeps,
  RemoveCourseInput,
} from './application/remove-course'
export { createListCourses } from './application/list-courses'
export type {
  ListCoursesDeps,
  ListCoursesInput,
} from './application/list-courses'
export { createListCourseStudents } from './application/list-course-students'
export type {
  ListCourseStudentsDeps,
  ListCourseStudentsInput,
} from './application/list-course-students'
export { createDetectAttendanceTrends } from './application/detect-attendance-trends'
export type {
  DetectAttendanceTrendsDeps,
  DetectAttendanceTrendsInput,
} from './application/detect-attendance-trends'
export { createSubmitNotice } from './application/submit-notice'
export type {
  SubmitNoticeDeps,
  SubmitNoticeInput,
  SubmitNoticeValue,
} from './application/submit-notice'
export { createListCourseNotices } from './application/list-course-notices'
export type {
  ListCourseNoticesDeps,
  ListCourseNoticesInput,
} from './application/list-course-notices'
export { createListStudentNotices } from './application/list-student-notices'
export type {
  ListStudentNoticesDeps,
  ListStudentNoticesInput,
} from './application/list-student-notices'
export { createDeletePerson } from './application/delete-person'
export { createEnrollPersonInCourse } from './application/enroll-person-in-course'
export type {
  EnrollPersonInCourseDeps,
  EnrollPersonInCourseInput,
} from './application/enroll-person-in-course'
export { createListCoursePeople } from './application/list-course-people'
export type {
  ListCoursePeopleDeps,
  ListCoursePeopleInput,
} from './application/list-course-people'
export { createUnenrollPersonFromCourse } from './application/unenroll-person-from-course'
export type {
  UnenrollPersonFromCourseDeps,
  UnenrollPersonFromCourseInput,
} from './application/unenroll-person-from-course'
export type {
  DeletePersonDeps,
  DeletePersonInput,
} from './application/delete-person'
export { createGetOrganization } from './application/get-organization'
export type {
  GetOrganizationDeps,
  GetOrganizationInput,
} from './application/get-organization'
export { createGetOrganizationDashboard } from './application/get-organization-dashboard'
export type {
  GetOrganizationDashboardDeps,
  GetOrganizationDashboardInput,
} from './application/get-organization-dashboard'
export { createGetPerson } from './application/get-person'
export type { GetPersonDeps, GetPersonInput } from './application/get-person'
export { createGetNextScheduledSession } from './application/get-next-scheduled-session'
export type {
  GetNextScheduledSessionDeps,
  GetNextScheduledSessionInput,
} from './application/get-next-scheduled-session'
export { createInvitePerson } from './application/invite-person'
export type {
  InvitePersonDeps,
  InvitePersonInput,
} from './application/invite-person'
export type {
  IssuedPersonInvitation,
  IssuePersonInvitationInput,
  RedeemPersonInvitationInput,
  ReissuePersonInvitationInput,
} from './application/person-invitations'
export { createListPeople } from './application/list-people'
export type { ListPeopleDeps, ListPeopleInput } from './application/list-people'
export { createPatchOrganization } from './application/patch-organization'
export type {
  PatchOrganizationDeps,
  PatchOrganizationInput,
} from './application/patch-organization'
export { createPatchPerson } from './application/patch-person'
export type {
  PatchPersonDeps,
  PatchPersonInput,
} from './application/patch-person'
export { createSdk } from './composition/create-sdk'
export { readPersistenceMode } from './composition/persistence-mode'
export type { PersistenceMode } from './composition/persistence-mode'
export type { CreateSdkInput, Sdk } from './composition/create-sdk'
export {
  createEnrollmentAssignedCourseCount,
  fixedAssignedCourseCount,
  zeroAssignedCourseCount,
} from './domain/assigned-course-count'
export type { AssignedCourseCount } from './domain/assigned-course-count'
export { asEmail, parseEmail } from './domain/email'
export type { Email } from './domain/email'
export {
  asIdentificationDocument,
  asTaxId,
  parseIdentificationDocument,
  parseTaxId,
} from './domain/identifier'
export type { IdentificationDocument, TaxId } from './domain/identifier'
export type { InvitationStatus } from './domain/invitation-status'
export type { Course } from './domain/course'
export type { CourseRepository } from './domain/course-repository'
export {
  asContractAddress,
  parseContractAddress,
} from './domain/contract-address'
export type { ContractAddress } from './domain/contract-address'
export type { EnrollmentRepository } from './domain/enrollment-repository'
export type { Organization } from './domain/organization'
export type { OrganizationRepository } from './domain/organization-repository'
export type { OrganizationPerson, Person } from './domain/person'
export type { PersonRecord } from './domain/person-record'
export type { PersonRole, PersonRoleAssignment } from './domain/person-role'
export { isStudent } from './domain/roles'
export { asUuid, parseDateOnly, parseUuid } from './domain/scalars'
export type { DateOnly, Uuid } from './domain/scalars'
export {
  asNonEmptyText,
  parseNonEmptyText,
  parseOptionalPhone,
} from './domain/text'
export type { NonEmptyText, Phone } from './domain/text'
export type { PersonRepository } from './domain/person-repository'
export type { WebProfile } from './domain/web-profile'
export { InMemoryCourseRepository } from './infrastructure/in-memory-course-repository'
export { InMemoryPersonRepository } from './infrastructure/in-memory-person-repository'
export {
  createPostgresHealthClient,
  healthUrl,
} from './infrastructure/postgres-health-client'
export type {
  FetchLike,
  PostgresHealthClientInput,
} from './infrastructure/postgres-health-client'
export type {
  AttendanceTrends,
  TrendInput,
  TrendPattern,
  TrendRecord,
  TrendScope,
} from './domain/attendance-trends'
export {
  createGroqTrendsClient,
  GROQ_CHAT_COMPLETIONS_URL,
  TRENDS_SYSTEM_PROMPT,
} from './infrastructure/groq-trends-client'
export type {
  GroqConfig,
  GroqFetch,
  GroqTrendsClientInput,
} from './infrastructure/groq-trends-client'
export type { Arrival, RegisterArrivalInput } from './domain/arrival'
export type {
  AttendanceCorrection,
  CorrectAttendanceInput,
  CorrectedStatus,
} from './domain/attendance-correction'
export type { AttendanceErrorReason } from './domain/attendance-errors'
export type {
  AttendanceRecord,
  AttendanceStatus,
  ClassStudent,
} from './domain/attendance-record'
export { codeForPeriod, codePeriodOf } from './domain/check-in-code'
export type {
  CheckInCode,
  GetCheckInCodeInput,
  ValidateCheckInCodeInput,
} from './domain/check-in-code'
export type {
  ClassSession,
  CloseSessionInput,
  OpenSessionInput,
  SessionState,
  SessionWithRecords,
} from './domain/class-session'
export type { StudentAttendance } from './application/teacher-sessions'
export type {
  CheckInReceiptLookup,
  StoredCheckInReceipt,
  StoredStudentAttendance,
  StoredTeacherSession,
  TeacherSessionRepository,
  TeacherSessionSnapshot,
  TeacherSessionWrite,
} from './domain/teacher-session-repository'
export type { CheckInReceipt } from './domain/arrival'
export type { TeacherSessionFetch } from './infrastructure/sqlite-teacher-session-client'
export { AppError } from './shared/app-error'
export type { AppErrorCode } from './shared/app-error'
export { err, ok } from './shared/result'
export type { Result } from './shared/result'

export type {
  AdminDirectoryRevision,
  AdminDirectoryState,
  AdminDirectoryStore,
} from './domain/admin-directory-state'
export type { PlanningCourse, ScheduledSession } from './domain/planning'
export type { NextScheduledSession } from './domain/next-scheduled-session'
export type { SessionBatch } from './application/manage-scheduled-sessions'
export { createPostgresAdminDirectoryStore } from './infrastructure/postgres-admin-directory-store'
export type {
  ClassNotice,
  ClassNoticeKind,
  ClassNoticeView,
  NoticeClass,
  NoticeSubmission,
} from './domain/class-notice'
export type {
  AddedClassNotice,
  ClassNoticeRepository,
} from './domain/class-notice-repository'
export type {
  AttendancePattern,
  CourseMetric,
  OrganizationCourse,
  OrganizationDashboard,
  PendingKind,
  QualityNote,
  ReviewStudent,
} from './domain/organization-dashboard'
export type {
  OperationalAttendance,
  OperationalAttendanceStatus,
  OperationalSession,
  OperationalSessionRepository,
  OperationalSessionStatus,
  OperationalSessionWithAttendances,
} from './domain/operational-session-repository'
