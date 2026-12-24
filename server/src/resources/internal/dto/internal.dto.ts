import { IsArray, IsOptional, IsUUID } from 'class-validator';
export class OperationDto {
  @IsArray() args!: unknown[];
  @IsOptional() @IsUUID() transaction?: string;
}
