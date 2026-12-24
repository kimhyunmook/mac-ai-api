import { HttpException, UsePipes, ValidationPipe } from '@nestjs/common';

// Studio clients distinguish malformed session requests (400) from invalid fields (422).
export function ValidateRequest(status: 400 | 422 = 422, forbidNonWhitelisted = false) {
  return UsePipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted,
      exceptionFactory: () => new HttpException('Invalid fields', status),
    }),
  );
}
