import { ValidateRequest } from '../../common/validate-request';
import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { OperationDto } from './dto/internal.dto';
import { InternalService } from './internal.service';
@ApiExcludeController()
@ValidateRequest(422, true)
@Controller('internal/data')
export class InternalController {
  constructor(private readonly service: InternalService) {}
  @Post(':operation')
  @HttpCode(200)
  async execute(@Param('operation') operation: string, @Body() body: OperationDto) {
    return { value: await this.service.execute(operation, body) };
  }
}
