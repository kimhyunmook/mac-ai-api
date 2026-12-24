import { IsString, Length, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CredentialsDto {
  @ApiProperty() @Matches(/^[\p{L}\p{N}_.-]{3,40}$/u) username!: string;
  @ApiProperty({ writeOnly: true })
  @IsString()
  @Length(12, 128)
  @Matches(/\S/)
  password!: string;
}

export class SessionDto {
  @ApiProperty({ writeOnly: true }) @Matches(/^[a-f0-9]{64}$/) token!: string;
}
