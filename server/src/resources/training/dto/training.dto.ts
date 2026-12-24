import { Type } from 'class-transformer';
import { IsInt, Min, Max, IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
export class ImportJobsQueryDto {
  @ApiPropertyOptional({ default: 50 }) @Type(() => Number) @IsInt() @Min(1) @Max(50) limit = 50;
  @ApiPropertyOptional({ default: 0 }) @Type(() => Number) @IsInt() @Min(0) @Max(2147483647) offset = 0;
}
export class TrainingJobParamsDto {
  @ApiProperty() @IsString() @IsNotEmpty() identifier!: string;
}
