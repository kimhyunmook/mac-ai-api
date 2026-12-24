import { HttpException } from '@nestjs/common';
export function check(ok: unknown, status = 422, message = 'Invalid fields'): asserts ok {
  if (!ok) throw new HttpException(message, status);
}
export function id(value: unknown) {
  check(
    typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) < 2n ** 63n,
    400,
    'Invalid identifier',
  );
  return BigInt(value);
}
