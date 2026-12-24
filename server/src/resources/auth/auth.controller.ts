import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ValidateRequest } from '../../common/validate-request';
import { AuthService } from './auth.service';
import { CredentialsDto, SessionDto } from './dto/auth.dto';

@ApiTags('auth')
@ValidateRequest(400, true)
@Controller('api/auth')
export class AuthController {
  constructor(private readonly service: AuthService) {}
  @Get('status') status() {
    return this.service.status();
  }
  @Post('setup') @HttpCode(200) setup(@Body() dto: CredentialsDto) {
    return this.service.authenticate(dto, true);
  }
  @Post('login') @HttpCode(200) login(@Body() dto: CredentialsDto) {
    return this.service.authenticate(dto, false);
  }
  @Post('verify') @HttpCode(200) verify(@Body() dto: SessionDto) {
    return this.service.verify(dto.token);
  }
  @Post('logout') @HttpCode(200) logout(@Body() dto: SessionDto) {
    return this.service.logout(dto.token);
  }
}
