import { ValidateRequest } from '../../common/validate-request';
import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { TrainingService } from './training.service';
import { ImportJobsQueryDto, TrainingJobParamsDto } from './dto/training.dto';
@ApiTags('training')
@ValidateRequest()
@Controller('api')
export class TrainingController {
  constructor(private readonly service: TrainingService) {}

  @Get('datasets')
  datasets() {
    return this.service.datasets();
  }

  @Get('training/jobs')
  jobs() {
    return this.service.jobs();
  }

  @Get('training/jobs/:identifier')
  job(@Param() p: TrainingJobParamsDto) {
    return this.service.job(p.identifier);
  }

  @Get('trained-models')
  models() {
    return this.service.models();
  }

  @Get('huggingface/jobs')
  imports(@Query() q: ImportJobsQueryDto) {
    return this.service.imports(q);
  }
}
