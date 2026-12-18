import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common'
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { CreatePersonCourseDto } from './create-person-course.dto'
import { PersonCourseResponseDto } from './person-course-response.dto'
import { PersonCourseRecord } from './person-course.repository'
import { PersonCourseService } from './person-course.service'

@ApiTags('person-course')
@Controller('person-course')
export class PersonCourseController {
  constructor(private readonly personCourse: PersonCourseService) {}

  @Get()
  @ApiOkResponse({ type: PersonCourseResponseDto, isArray: true })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async list(): Promise<PersonCourseResponseDto[]> {
    const personCourses = await this.personCourse.retrieveAllPersonCourses()
    return personCourses.map(toPersonCourseResponse)
  }

  @Post()
  @ApiCreatedResponse({ type: PersonCourseResponseDto })
  @ApiBadRequestResponse({
    description: 'El cuerpo es inválido o un id no es UUID',
  })
  @ApiNotFoundResponse({
    description: 'No existe la persona o el curso',
  })
  @ApiConflictResponse({
    description:
      'Esa persona ya está matriculada en ese curso, o no es student ni teacher',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async create(
    @Body() body: CreatePersonCourseDto,
  ): Promise<PersonCourseResponseDto> {
    const enrollment = await this.personCourse.enrollPerson({
      person_id: body.person_id,
      course_id: body.course_id,
    })
    return toPersonCourseResponse(enrollment)
  }

  @Delete(':personId/:courseId')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Se borró la matrícula' })
  @ApiBadRequestResponse({ description: 'personId o courseId no es un UUID' })
  @ApiNotFoundResponse({
    description: 'No existe esa persona en ese curso',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async remove(
    @Param('personId', ParseUUIDPipe) personId: string,
    @Param('courseId', ParseUUIDPipe) courseId: string,
  ): Promise<void> {
    await this.personCourse.unenrollPerson({
      person_id: personId,
      course_id: courseId,
    })
  }
}

function toPersonCourseResponse(
  enrollment: PersonCourseRecord,
): PersonCourseResponseDto {
  return {
    person_id: enrollment.person_id,
    course_id: enrollment.course_id,
  }
}
