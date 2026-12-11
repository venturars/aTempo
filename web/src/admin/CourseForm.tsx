import { useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useAdminStore, type Course } from './adminStore'
import { useAdminText, type AdminError } from './adminText'
import { FormError } from './adminUi'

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
  const [studentIds, setStudentIds] = useState<string[]>(course?.studentIds ?? [])
  const [error, setError] = useState<AdminError | ''>('')
  const [isSaving, setIsSaving] = useState(false)
  const t = useAdminText()
  const teachers = people.filter(
    (person) => person.organizationId === organization.id && person.roles.includes('teacher')
  )
  const students = people.filter(
    (person) => person.organizationId === organization.id && person.roles.includes('student')
  )

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (isSaving) return
    setError('')
    setIsSaving(true)
    const input = { name, teacherId, studentIds }
    let result: Awaited<ReturnType<typeof createCourse>>
    try {
      result = course ? await updateCourse(course.id, input) : await createCourse(input)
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
          disabled={isSaving}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="course-teacher">{t('common.teacher')}</label>
        <select
          id="course-teacher"
          className="select w-full"
          disabled={isSaving}
          value={teacherId}
          onChange={(event) => setTeacherId(event.target.value)}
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
      <fieldset className="field" disabled={isSaving}>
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
        <button className="btn btn-primary" type="submit" disabled={isSaving}>
          {isSaving ? t('common.saving') : course ? t('common.saveChanges') : t('courseForm.save')}
        </button>
        <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={isSaving}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}
