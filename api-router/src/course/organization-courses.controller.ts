import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  type Type,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger'
import type { Request } from 'express'
import { AdminDirectoryGuard } from '../auth/admin-directory.guard'
import { createContractValidationPipe } from '../contract/contract-validation.pipe'
import { CourseService } from './course.service'
import { CreateCourseDto } from './create-course.dto'
import { CourseResponseDto } from './course-response.dto'
import { PatchCourseDto } from './patch-course.dto'
import { PlanningCourseDto, PlanningCourseResponseDto } from './planning.dto'
import { PlanningService } from './planning.service'

const validation = createContractValidationPipe()

async function courseBody<T>(type: Type<T>, body: unknown): Promise<T> {
  return (await validation.transform(body, {
    type: 'body',
    metatype: type,
  })) as T
}

const courseResponse = {
  oneOf: [
    { $ref: getSchemaPath(CourseResponseDto) },
    { $ref: getSchemaPath(PlanningCourseResponseDto) },
  ],
}

const viewQuery = { name: 'view', required: false, enum: ['planning'] }

@ApiTags('courses')
@ApiBearerAuth()
@ApiExtraModels(
  CreateCourseDto,
  PatchCourseDto,
  CourseResponseDto,
  PlanningCourseDto,
  PlanningCourseResponseDto,
)
@UseGuards(AdminDirectoryGuard)
@Controller('organizations/:organizationId/courses')
export class OrganizationCoursesController {
  constructor(
    private readonly courses: CourseService,
    private readonly planning: PlanningService,
  ) {}

  @Post()
  @ApiQuery(viewQuery)
  @ApiBody({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(CreateCourseDto) },
        { $ref: getSchemaPath(PlanningCourseDto) },
      ],
    },
  })
  @ApiCreatedResponse({ schema: courseResponse })
  async create(
    @Param('organizationId') organizationId: string,
    @Query('view') view: string | undefined,
    @Body() body: unknown,
    @Req() request: Request,
  ): Promise<CourseResponseDto | PlanningCourseResponseDto> {
    if (view === 'planning')
      return this.planning.createCourse(
        organizationId,
        await courseBody(PlanningCourseDto, body),
        request,
      )
    return this.courses.create(
      organizationId,
      await courseBody(CreateCourseDto, body),
    )
  }

  @Get()
  @ApiQuery(viewQuery)
  @ApiOkResponse({ schema: { type: 'array', items: courseResponse } })
  list(
    @Param('organizationId') organizationId: string,
    @Query('view') view: string | undefined,
    @Req() request: Request,
  ): Promise<CourseResponseDto[] | PlanningCourseResponseDto[]> {
    return view === 'planning'
      ? this.planning.listCourses(organizationId, request)
      : this.courses.list(organizationId)
  }

  @Get(':courseId')
  @ApiQuery(viewQuery)
  @ApiOkResponse({ schema: courseResponse })
  get(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Query('view') view: string | undefined,
    @Req() request: Request,
  ): Promise<CourseResponseDto | PlanningCourseResponseDto> {
    return view === 'planning'
      ? this.planning.getCourse(organizationId, courseId, request)
      : this.courses.get(organizationId, courseId)
  }

  @Patch(':courseId')
  @ApiQuery(viewQuery)
  @ApiBody({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(PatchCourseDto) },
        { $ref: getSchemaPath(PlanningCourseDto) },
      ],
    },
  })
  @ApiOkResponse({ schema: courseResponse })
  async patch(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Query('view') view: string | undefined,
    @Body() body: unknown,
    @Req() request: Request,
  ): Promise<CourseResponseDto | PlanningCourseResponseDto> {
    if (view === 'planning')
      return this.planning.patchCourse(
        organizationId,
        courseId,
        await courseBody(PlanningCourseDto, body),
        request,
      )
    return this.courses.patch(
      organizationId,
      courseId,
      await courseBody(PatchCourseDto, body),
    )
  }

  @Delete(':courseId')
  @ApiQuery(viewQuery)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  remove(
    @Param('organizationId') organizationId: string,
    @Param('courseId') courseId: string,
    @Query('view') view: string | undefined,
    @Req() request: Request,
  ): Promise<void> {
    return view === 'planning'
      ? this.planning.removeCourse(organizationId, courseId, request)
      : this.courses.remove(organizationId, courseId)
  }
}
