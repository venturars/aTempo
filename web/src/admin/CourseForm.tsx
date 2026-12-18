import { useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  courseTeacherIds,
  isCourseStudent,
  useAdminStore,
  type Course,
  type CreateCourseInput
} from './adminStore'
import { useAdminText, type AdminError } from './adminText'
import { FormError } from './adminUi'
import { Button } from 'atempo-ui'
import { newCreationKey } from '../shared/newCreationKey'

function sameAssignments(first: string[], second: string[]): boolean {
  return first.length === second.length && first.every((id) => second.includes(id))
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
  const { people, createCourse, updateCourse, organization } = useAdminStore()
  const navigate = useNavigate()
  const [name, setName] = useState(course?.name ?? '')
  const [teacherId, setTeacherId] = useState(course?.teacherId ?? '')
  const [additionalTeacherIds, setAdditionalTeacherIds] = useState(() =>
    course ? courseTeacherIds(course).slice(1) : []
  )
  const [studentIds, setStudentIds] = useState<string[]>(course?.studentIds ?? [])
  const [editing] = useState(() => course ?? null)
  const [pendingCreation, setPendingCreation] = useState<{
    key: string
    input: CreateCourseInput
  } | null>(null)
  const [error, setError] = useState<AdminError | ''>('')
  const [isSaving, setIsSaving] = useState(false)
  const t = useAdminText()
  const organizationPeople = people.filter((person) => person.organizationId === organization.id)
  const teachers = organizationPeople.filter((person) => person.roles.includes('teacher'))
  const additionalTeachers = teachers.filter((person) => person.id !== teacherId)
  const students = people.filter((person) => isCourseStudent(person, organization.id))
  const eligibleStudentIds = new Set(students.map((person) => person.id))
  const ineligibleStudentIds = studentIds.filter((id) => !eligibleStudentIds.has(id))

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (isSaving) return
    setError('')
    setIsSaving(true)
    const teacherIds = [teacherId, ...additionalTeacherIds]
    const input = {
      name,
      teacherId,
      ...(additionalTeacherIds.length > 0 ? { teacherIds } : {}),
      studentIds
    }
    let result: Awaited<ReturnType<typeof updateCourse>>
    try {
      if (editing) {
        const teachersChanged =
          teacherId !== editing.teacherId || !sameAssignments(teacherIds, courseTeacherIds(editing))
        result = await updateCourse(editing.id, {
          version: editing.version,
          openingName: editing.name,
          ...(name.trim() !== editing.name ? { name } : {}),
          ...(teachersChanged ? { teacherId, teacherIds: input.teacherIds } : {}),
          ...(!sameAssignments(studentIds, editing.studentIds) ? { studentIds } : {})
        })
      } else {
        const submitted = pendingCreation ?? { key: newCreationKey(), input }
        const creation = await createCourse(submitted.input, {
          key: submitted.key,
          retry: pendingCreation !== null
        })
        if (!creation.ok && creation.confirmationPending) {
          setPendingCreation(submitted)
          setError('errors.courseCreationPending')
          return
        }
        if (creation.ok) setPendingCreation(submitted)
        if (!creation.ok && creation.validationRejected) setPendingCreation(null)
        result = creation
      }
    } finally {
      setIsSaving(false)
    }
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
          disabled={isSaving || pendingCreation !== null}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="course-teacher">{t('common.teacher')}</label>
        <select
          id="course-teacher"
          className="select w-full"
          disabled={isSaving || pendingCreation !== null}
          value={teacherId}
          onChange={(event) => {
            const selected = event.target.value
            setAdditionalTeacherIds((ids) =>
              ids.includes(selected) ? ids.map((id) => (id === selected ? teacherId : id)) : ids
            )
            setTeacherId(selected)
          }}
        >
          <option value="" disabled>
            {t('courseForm.chooseTeacher')}
          </option>
          {teachers.map((person) => (
            <option key={person.id} value={person.id}>
              {person.state === 'invited'
                ? t('common.withPendingInvitation', { name: person.name })
                : person.name}
            </option>
          ))}
        </select>
      </div>
      {teacherId && additionalTeachers.length > 0 ? (
        <fieldset className="field" disabled={isSaving || pendingCreation !== null}>
          <legend>{t('courseForm.additionalTeachers')}</legend>
          <div className="flex max-h-48 flex-col gap-3 overflow-y-auto py-2">
            {additionalTeachers.map((person) => (
              <label className="flex items-start gap-3 text-sm" key={person.id}>
                <input
                  className="checkbox checkbox-sm mt-0.5"
                  type="checkbox"
                  checked={additionalTeacherIds.includes(person.id)}
                  onChange={(event) =>
                    setAdditionalTeacherIds((current) =>
                      event.target.checked
                        ? [...current, person.id]
                        : current.filter((id) => id !== person.id)
                    )
                  }
                />
                <span>
                  {person.state === 'invited'
                    ? t('common.withPendingInvitation', { name: person.name })
                    : person.name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      <fieldset className="field" disabled={isSaving || pendingCreation !== null}>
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
          {ineligibleStudentIds.map((id) => (
            <label className="flex items-start gap-3 text-sm" key={id}>
              <input
                className="checkbox checkbox-sm mt-0.5"
                type="checkbox"
                checked
                onChange={() =>
                  setStudentIds((current) => current.filter((studentId) => studentId !== id))
                }
              />
              <span>
                {organizationPeople.find((person) => person.id === id)?.name ?? id}
                <span className="block text-xs text-base-content/60">
                  {t('courseForm.ineligibleEnrollment')}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <FormError message={error} />
      <div className="flex flex-wrap gap-3">
        <Button tone="primary" type="submit" disabled={isSaving}>
          {isSaving ? t('common.saving') : course ? t('common.saveChanges') : t('courseForm.save')}
        </Button>
        <Button variant="ghost" type="button" onClick={onCancel} disabled={isSaving}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}
