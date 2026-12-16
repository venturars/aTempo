import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Button, textLinkClassName, usePagination } from 'atempo-ui'
import { pageSize } from '../shared/pageSize'
import {
  courseTeacherIds,
  courseTeachers,
  useAdminStore,
  type Course,
  type Person
} from './adminStore'
import { useAdminText } from './adminText'
import { AdminListPages, PageHeading } from './adminUi'
import { CourseForm } from './CourseForm'

export function CoursesScreen({ mine = false }: { mine?: boolean }): React.JSX.Element {
  const { courses, people, currentPersonId, organization } = useAdminStore()
  const [creating, setCreating] = useState(false)
  const t = useAdminText()
  const shown = courses.filter(
    (course) =>
      course.organizationId === organization.id &&
      (!mine || (currentPersonId !== null && courseTeacherIds(course).includes(currentPersonId)))
  )

  return (
    <>
      <PageHeading
        title={mine ? t('courses.myClasses') : t('courses.title')}
        description={mine ? t('courses.myDescription') : t('courses.description')}
      >
        {!mine && !creating ? (
          <Button tone="primary" type="button" onClick={() => setCreating(true)}>
            {t('courses.create')}
          </Button>
        ) : null}
      </PageHeading>
      {mine ? (
        <Link className={textLinkClassName({}, 'w-fit text-sm')} to="/admin">
          {t('courses.backToAdmin')}
        </Link>
      ) : null}
      {creating && !mine ? <CourseForm onCancel={() => setCreating(false)} /> : null}
      {shown.length === 0 ? (
        <p className="text-base-content/60">{mine ? t('courses.myEmpty') : t('courses.empty')}</p>
      ) : (
        <CoursesTable courses={shown} people={people} mine={mine} />
      )}
    </>
  )
}

export function CoursesTable({
  courses,
  people,
  mine
}: {
  courses: Course[]
  people: Person[]
  mine: boolean
}): React.JSX.Element {
  const t = useAdminText()
  const pages = usePagination(courses, pageSize)
  return (
    <div className="panel-card min-w-0 overflow-hidden rounded-box">
      <div className="overflow-x-auto">
        <table className="table panel-table">
          <caption className="sr-only">
            {mine ? t('courses.myCaption') : t('courses.caption')}
          </caption>
          <thead>
            <tr>
              <th>{t('courses.course')}</th>
              <th>{t('common.teachers')}</th>
              <th>{t('common.students')}</th>
            </tr>
          </thead>
          <tbody>
            {pages.items.map((course) => (
              <tr key={course.id}>
                <td className="font-medium">
                  <CourseLink course={course} mine={mine} />
                </td>
                <td>
                  {courseTeachers(course, people)
                    .map((person) => person.name)
                    .join(', ')}
                </td>
                <td>{course.studentIds.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AdminListPages
        pages={pages}
        range="courses.range"
        navigation={mine ? 'courses.myPages' : 'courses.pages'}
        className="border-t border-base-content/4 px-5 py-3"
      />
    </div>
  )
}

function CourseLink({ course, mine }: { course: Course; mine: boolean }): React.JSX.Element {
  return mine ? (
    <Link
      className={textLinkClassName({ hover: true })}
      to="/admin/my-classes/$courseId"
      params={{ courseId: course.id }}
    >
      {course.name}
    </Link>
  ) : (
    <Link
      className={textLinkClassName({ hover: true })}
      to="/admin/courses/$courseId"
      params={{ courseId: course.id }}
    >
      {course.name}
    </Link>
  )
}
