import { IsIn, IsBoolean, IsString, Length, ValidateIf, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
const actions = ['server', 'sync', 'tool', 'skill'] as const;
export class ChangeMcpDto {
  @ApiProperty({ enum: actions }) @IsIn(actions) action!: (typeof actions)[number];
  @ApiProperty() @IsString() @Length(1, 64) name!: string;
  @ApiPropertyOptional()
  @ValidateIf((m) => m.action !== 'sync' || m.enabled != null)
  @IsBoolean()
  enabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 64) skill?: string;
}
