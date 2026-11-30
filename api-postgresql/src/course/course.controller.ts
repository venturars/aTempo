import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { CourseResponseDto } from './course-response.dto'
import { CourseChanges, CourseRecord, NewCourse } from './course.repository'
import { CourseService } from './course.service'
import { CreateCourseDto } from './create-course.dto'
import { PatchCourseDto } from './patch-course.dto'

@ApiTags('course')
@Controller('course')
export class CourseController {
  constructor(private readonly courseService: CourseService) {}

  @Get()
  @ApiOkResponse({ type: CourseResponseDto, isArray: true })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async retrieveAllCourses(): Promise<CourseResponseDto[]> {
    const courses = await this.courseService.retrieveAllCourses()
    return courses.map(toCourseResponse)
  }

  @Post()
  @ApiCreatedResponse({ type: CourseResponseDto })
  @ApiBadRequestResponse({
    description:
      'El cuerpo es inválido, organization_id no es UUID, una fecha no lleva zona horaria o end_at no es posterior a start_at',
  })
  @ApiNotFoundResponse({ description: 'No existe la organización' })
  @ApiConflictResponse({
    description: 'Siglas o dirección de contrato duplicadas',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async addCourse(@Body() body: CreateCourseDto): Promise<CourseResponseDto> {
    const course = await this.courseService.addCourse(toNewCourse(body))
    return toCourseResponse(course)
  }

  @Get(':id')
  @ApiOkResponse({ type: CourseResponseDto })
  @ApiBadRequestResponse({ description: 'El id no es un UUID' })
  @ApiNotFoundResponse({ description: 'No existe un curso con ese id' })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async retrieveCourseById(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CourseResponseDto> {
    const course = await this.courseService.retrieveCourseById(id)
    if (course === null) {
      throw new NotFoundException()
    }
    return toCourseResponse(course)
  }

  @Patch(':id')
  @ApiOkResponse({ type: CourseResponseDto })
  @ApiBadRequestResponse({
    description:
      'El id no es un UUID, el cuerpo es inválido o no trae cambios, una fecha no lleva zona horaria o end_at no es posterior a start_at',
  })
  @ApiNotFoundResponse({ description: 'No existe un curso con ese id' })
  @ApiConflictResponse({
    description: 'Siglas o dirección de contrato duplicadas',
  })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async modifyCourse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PatchCourseDto,
  ): Promise<CourseResponseDto> {
    const course = await this.courseService.modifyCourse(
      id,
      toCourseChanges(body),
    )
    return toCourseResponse(course)
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Borra el curso y sus matrículas' })
  @ApiBadRequestResponse({ description: 'El id no es un UUID' })
  @ApiNotFoundResponse({ description: 'No existe un curso con ese id' })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL no responde' })
  async removeCourse(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.courseService.removeCourse(id)
  }
}

function toNewCourse(body: CreateCourseDto): NewCourse {
  return {
    organization_id: body.organization_id,
    name: body.name,
    acronym: body.acronym,
    start_at: body.start_at,
    end_at: body.end_at,
    contract_address: body.contract_address,
  }
}

// Solo viajan los campos que trae la petición.
function toCourseChanges(body: PatchCourseDto): CourseChanges {
  return {
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.acronym !== undefined ? { acronym: body.acronym } : {}),
    ...(body.start_at !== undefined ? { start_at: body.start_at } : {}),
    ...(body.end_at !== undefined ? { end_at: body.end_at } : {}),
    ...(body.contract_address !== undefined
      ? { contract_address: body.contract_address }
      : {}),
  }
}

function toCourseResponse(course: CourseRecord): CourseResponseDto {
  return {
    id: course.id,
    organization_id: course.organization_id,
    name: course.name,
    acronym: course.acronym,
    start_at: course.start_at,
    end_at: course.end_at,
    contract_address: course.contract_address,
  }
}
