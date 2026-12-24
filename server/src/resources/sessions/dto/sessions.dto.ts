import {
  IsOptional,
  IsObject,
  IsString,
  IsInt,
  Min,
  Max,
  IsIn,
  IsArray,
  Matches,
  IsDefined,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import type { Prisma } from '../../../../generated/client';

export class SessionParamsDto {
  @ApiProperty() @Matches(/^[1-9]\d{0,18}$/) session!: string;
}
export class TurnParamsDto extends SessionParamsDto {
  @ApiProperty() @Matches(/^[1-9]\d{0,18}$/) turn!: string;
}
export class SessionDirectoryDto {
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() dir?: string;
}
export class SummaryDto {
  @ApiProperty()
  @Transform(({ value }) =>
    typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value,
  )
  @Matches(/^[1-9]\d{0,18}$/)
  through_turn_id!: string;
  @ApiProperty() @Matches(/\S/) summary!: string;
}
export class BeginTurnDto extends SessionDirectoryDto {
  @ApiProperty({ enum: ['/api/chat', '/api/agent/chat'] })
  @IsIn(['/api/chat', '/api/agent/chat'])
  endpoint!: string;
  // Preserve provider-specific fields when recording the original request.
  @ApiProperty({ type: Object, additionalProperties: true })
  @IsDefined()
  @IsObject()
  request_body!: Prisma.InputJsonObject;
}
export class FinishTurnDto {
  @ApiProperty({ enum: ['completed', 'failed', 'cancelled'] })
  @IsIn(['completed', 'failed', 'cancelled'])
  status!: 'completed' | 'failed' | 'cancelled';
  @ApiPropertyOptional() @IsOptional() @Matches(/\S/) assistant?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(100) @Max(599) http_status?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() content_type?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() response_body?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() failure?: string;
  @ApiPropertyOptional({ type: Array }) @IsOptional() @IsArray() references?: Prisma.InputJsonValue[];
}
