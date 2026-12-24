import { Type } from 'class-transformer';
import {
  IsString,
  IsOptional,
  IsInt,
  IsBoolean,
  IsObject,
  IsArray,
  ArrayMaxSize,
  ArrayMinSize,
  IsIn,
  Min,
  Max,
  MaxLength,
  ValidateNested,
  IsDefined,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { types } from '../database-explorer.policy';
export class BrowseDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(130) table?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8192) record?: string;
  @ApiPropertyOptional() @Type(() => Number) @IsInt() @Min(1) @Max(85000000) page = 1;
}
class NamedDto {
  @ApiProperty() @IsString() name!: string;
}
class ColumnDto extends NamedDto {
  @ApiProperty({ enum: types }) @IsIn(types) type!: string;
  @ApiPropertyOptional() @IsBoolean() required = false;
}
export class CreateTableDto extends NamedDto {
  @ApiPropertyOptional() @IsBoolean() auto_id = true;
  @ApiProperty({ type: [ColumnDto] })
  @IsArray()
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => ColumnDto)
  columns!: ColumnDto[];
}
export class TargetDto extends NamedDto {
  @ApiProperty() @IsInt() @Min(1) @Max(4294967295) relation_id!: number;
}
export class RenameTableDto extends TargetDto {
  @ApiProperty() @IsString() new_name!: string;
}
export class DropTableDto extends TargetDto {
  @ApiProperty() @IsString() confirmation!: string;
}
export class InsertRecordDto extends TargetDto {
  @ApiProperty({ type: Object }) @IsDefined() @IsObject() values!: Record<string, string | null>;
}
export class DeleteRecordDto extends TargetDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(2)
  @IsString({ each: true })
  revision!: [string, string];
}
export class UpdateRecordDto extends DeleteRecordDto {
  @ApiProperty({ type: Object }) @IsDefined() @IsObject() values!: Record<string, string | null>;
}
