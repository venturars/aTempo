import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Patch,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import {
  PatchAdminDirectoryDto,
  SaveAdminDirectoryDto,
} from './admin-directory.dto'
import { AdminDirectoryGuard } from './admin-directory.guard'
import { AdminDirectoryRepository } from './admin-directory.repository'
import { isDirectoryV1, isDirectoryChanges } from './admin-directory-validation'

@ApiExcludeController()
@UseGuards(AdminDirectoryGuard)
@Controller('internal/admin-directory-state')
export class AdminDirectoryController {
  constructor(private readonly snapshots: AdminDirectoryRepository) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read(@Query('format') format?: string) {
    return this.snapshots.read(format === '2')
  }

  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  async save(@Body() body: SaveAdminDirectoryDto): Promise<void> {
    if (!isDirectoryV1(body.state)) throw new BadRequestException()
    if (!(await this.snapshots.save(body))) throw new ConflictException()
  }

  @Patch()
  @HttpCode(HttpStatus.NO_CONTENT)
  async patch(@Body() body: PatchAdminDirectoryDto): Promise<void> {
    if (!isDirectoryChanges(body.changes)) throw new BadRequestException()
    if (!(await this.snapshots.patch(body))) throw new ConflictException()
  }
}
