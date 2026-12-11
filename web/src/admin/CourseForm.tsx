import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useAdminStore, type Course } from './adminStore'
import { useAdminText, type AdminError } from './adminText'
import { FormError } from './adminUi'

function localDateTime(value?: string): string {
  if (!value) return ''
  const date = new Date(value)
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 23)
}

export function CourseForm({
  course,
  onCancel,
  onSaved
}: {
  course?: Course
  onCancel: () => void
  onSaved?: () => void
}): React.JSX.Element {
  const { people, createCourse, updateCourse, organization, usesSchedulingApi } = useAdminStore()
  const navigate = useNavigate()
  const [name, setName] = useState(course?.name ?? '')
  const [acronym, setAcronym] = useState(course?.details?.acronym ?? '')
  const [startAt, setStartAt] = useState(() => localDateTime(course?.details?.startAt))
  const [endAt, setEndAt] = useState(() => localDateTime(course?.details?.endAt))
  const [contractAddress, setContractAddress] = useState(course?.details?.contractAddress ?? '')
  const submitting = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const needsTeacherChoice = usesSchedulingApi && (course?.teacherIds?.length ?? 0) > 1
  const [teacherId, setTeacherId] = useState(needsTeacherChoice ? '' : (course?.teacherId ?? ''))
  const [studentIds, setStudentIds] = useState<string[]>(course?.studentIds ?? [])
  const [error, setError] = useState<AdminError | ''>('')
  const t = useAdminText()
  const teachers = people.filter(
    (person) => person.organizationId === organization.id && person.roles.includes('teacher')
  )
  const students = people.filter(
    (person) => person.organizationId === organization.id && person.roles.includes('student')
  )

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setIsSubmitting(true)
    setError('')
    const details = usesSchedulingApi
      ? {
          acronym,
          startAt:
            startAt === localDateTime(course?.details?.startAt)
              ? (course?.details?.startAt ?? '')
              : startAt,
          endAt:
            endAt === localDateTime(course?.details?.endAt)
              ? (course?.details?.endAt ?? '')
              : endAt,
          contractAddress
        }
      : undefined
    const input = { name, teacherId, studentIds, details }
    try {
      const result = await (course ? updateCourse(course.id, input) : createCourse(input))
      if (!result.ok) {
        setError(result.error)
        return
      }
      if (onSaved) {
        onSaved()
        return
      }
      void navigate({
        to: '/admin/courses/$courseId',
        params: { courseId: result.value.id }
      })
    } finally {
      submitting.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <form
      noValidate
      className="flex max-w-lg flex-col gap-5"
      onSubmit={(event) => void onSubmit(event)}
      aria-label={course ? t('courseForm.edit') : t('courseForm.create')}
    >
      <h2 className="text-lg font-semibold">
        {course ? t('courseForm.edit') : t('courseForm.new')}
      </h2>
      <div className="field">
        <label htmlFor="course-name">{t('courseForm.name')}</label>
        <input
          autoFocus
          id="course-name"
          className="input w-full"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {usesSchedulingApi ? (
        <>
          <div className="field">
            <label htmlFor="course-acronym">{t('courseForm.acronym')}</label>
            <input
              id="course-acronym"
              className="input w-full"
              required
              value={acronym}
              onChange={(event) => setAcronym(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="course-start-at">{t('courseForm.startAt')}</label>
            <input
              id="course-start-at"
              className="input w-full"
              required
              type="datetime-local"
              step="any"
              value={startAt}
              onChange={(event) => setStartAt(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="course-end-at">{t('courseForm.endAt')}</label>
            <input
              id="course-end-at"
              className="input w-full"
              required
              type="datetime-local"
              step="any"
              value={endAt}
              onChange={(event) => setEndAt(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="course-contract-address">{t('courseForm.contractAddress')}</label>
            <input
              id="course-contract-address"
              className="input w-full"
              required
              value={contractAddress}
              onChange={(event) => setContractAddress(event.target.value)}
            />
          </div>
        </>
      ) : null}
      <div className="field">
        <label htmlFor="course-teacher">{t('common.teacher')}</label>
        <select
          id="course-teacher"
          className="select w-full"
          value={teacherId}
          onChange={(event) => setTeacherId(event.target.value)}
        >
          <option value="" disabled={!usesSchedulingApi || needsTeacherChoice}>
            {t(
              usesSchedulingApi && !needsTeacherChoice
                ? 'courseForm.noTeacher'
                : 'courseForm.chooseTeacher'
            )}
          </option>
          {teachers.map((person) => (
            <option key={person.id} value={person.id}>
              {person.state === 'invited'
                ? t('common.withPendingInvitation', { name: person.name })
                : person.name}
            </option>
          ))}
        </select>
        {needsTeacherChoice ? (
          <p className="text-sm text-base-content/60">{t('courseForm.chooseRemainingTeacher')}</p>
        ) : null}
      </div>
      <fieldset className="field">
        <legend>{t('common.students')}</legend>
        <div className="flex max-h-64 flex-col gap-3 overflow-y-auto py-2">
          {students.map((person) => (
            <label className="flex items-start gap-3 text-sm" key={person.id}>
              <input
                className="checkbox checkbox-sm mt-0.5"
                type="checkbox"
                checked={studentIds.includes(person.id)}
                onChange={(event) =>
                  setStudentIds((current) =>
                    event.target.checked
                      ? [...current, person.id]
                      : current.filter((id) => id !== person.id)
                  )
                }
              />
              <span>
                {person.name}
                {person.state === 'invited' ? (
                  <span className="block text-xs text-base-content/60">
                    {t('common.pendingInvitation')}
                  </span>
                ) : null}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <FormError message={error} />
      <div className="flex flex-wrap gap-3">
        <button className="btn btn-primary" type="submit" disabled={isSubmitting}>
          {isSubmitting
            ? t('common.saving')
            : course
              ? t('common.saveChanges')
              : t('courseForm.save')}
        </button>
        <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={isSubmitting}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}
