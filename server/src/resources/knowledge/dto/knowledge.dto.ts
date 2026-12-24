import { IsOptional, IsInt, Min, Max, IsBoolean, IsString, Matches, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
export class KnowledgeQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
}
export class CreateDocumentDto {
  @ApiProperty()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(/\S/)
  @Matches(/^[^\0]+$/)
  @MaxLength(160)
  title!: string;
  @ApiProperty() @Matches(/\S/) @Matches(/^[^\0]+$/) content!: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^[^\0/]*$/)
  @MaxLength(255)
  filename?: string;
  @ApiProperty() @IsBoolean() enabled!: boolean;
}
export class DocumentVersionDto {
  @ApiProperty() @IsString() id!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(Number.MAX_SAFE_INTEGER) revision!: number;
}
export class UpdateDocumentDto extends IntersectionType(CreateDocumentDto, DocumentVersionDto) {}
