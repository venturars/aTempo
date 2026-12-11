import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Put,
  UseGuards,
} from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import { SaveAdminDirectoryDto } from './admin-directory.dto'
import { AdminDirectoryGuard } from './admin-directory.guard'
import { AdminDirectoryRepository } from './admin-directory.repository'

@ApiExcludeController()
@UseGuards(AdminDirectoryGuard)
@Controller('internal/admin-directory-state')
export class AdminDirectoryController {
  constructor(private readonly snapshots: AdminDirectoryRepository) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  read() {
    return this.snapshots.read()
  }

  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  async save(@Body() body: SaveAdminDirectoryDto): Promise<void> {
    if (!(await this.snapshots.save(body))) throw new ConflictException()
  }
}
