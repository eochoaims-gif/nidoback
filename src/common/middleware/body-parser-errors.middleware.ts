import { HttpException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { BODY_PARSER_ERRORS } from '../filters/api-exception.filter';

/**
 * Middleware de error de Express, justo detrás de los parsers del cuerpo.
 * NestJS convierte el `SyntaxError` de un JSON mal formado en un BadRequestException genérico
 * (con el mensaje interno del parser y sin el error original), así que se traduce aquí,
 * cuando aún se sabe qué falló: 400 `invalid_json`, 413 `payload_too_large`…
 */
export function bodyParserErrors(error: unknown, _req: Request, _res: Response, next: NextFunction): void {
  const { type, status, expose } = (error ?? {}) as { type?: unknown; status?: unknown; expose?: unknown };
  const known = typeof type === 'string' ? BODY_PARSER_ERRORS[type] : undefined;
  if (known && expose === true && typeof status === 'number' && status >= 400 && status < 500) {
    next(new HttpException({ code: known.code, message: known.message }, status));
    return;
  }
  next(error);
}
