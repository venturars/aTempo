import { Injectable } from '@nestjs/common'
import {
  CourseChanges,
  CourseRecord,
  CourseRepository,
  NewCourse,
} from './course.repository'

@Injectable()
export class CourseService {
  constructor(private readonly courses: CourseRepository) {}

  retrieveAllCourses(): Promise<CourseRecord[]> {
    return this.courses.retrieveAllCourses()
  }

  retrieveCourseById(id: string): Promise<CourseRecord | null> {
    return this.courses.retrieveCourseById(id)
  }

  addCourse(course: NewCourse): Promise<CourseRecord> {
    return this.courses.addCourse(course)
  }

  modifyCourse(id: string, changes: CourseChanges): Promise<CourseRecord> {
    return this.courses.modifyCourse(id, changes)
  }

  removeCourse(id: string): Promise<void> {
    return this.courses.removeCourse(id)
  }
}
