import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import type { Response } from 'express';
import { reportError } from '../monitoring/error-reporting';

/**
 * Formato único de error acordado con el frontend (src/services/http/api-error.ts):
 *
 *   { "error": { "code": "plan_limit_reached", "message": "…", "details": { … } } }
 *
 * - `code` es estable y en snake_case: la interfaz lo traduce; `message` es solo para depurar.
 * - 401/403/404/429/5xx usan códigos genéricos (`unauthorized`, `not_found`…) que el cliente
 *   reconoce; el motivo concreto va en `details.reason`.
 * - Los errores no controlados nunca exponen detalles internos.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.toError(exception);
    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack ?? exception.message : String(exception));
      const request = host.switchToHttp().getRequest<{ method?: string; path?: string }>();
      reportError(exception, { method: request?.method, path: request?.path });
    }
    response.status(status).json({ error: body });
  }

  private toError(exception: unknown): { status: number; body: { code: string; message: string; details: Record<string, unknown> } } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();
      const payload: Record<string, unknown> = typeof raw === 'string' ? { message: raw } : { ...(raw as Record<string, unknown>) };
      const specific = typeof payload.code === 'string' ? payload.code : undefined;
      const rawMessage = payload.message;
      delete payload.code;
      delete payload.message;
      delete payload.statusCode;
      delete payload.error;

      // Errores de class-validator: lista de mensajes por campo.
      if (status === HttpStatus.BAD_REQUEST && Array.isArray(rawMessage)) {
        return {
          status,
          body: { code: 'validation_error', message: 'Datos no válidos.', details: { ...payload, fields: rawMessage } },
        };
      }

      const message = typeof rawMessage === 'string' ? rawMessage : exception.message;
      const generic = GENERIC_CODES[status];
      const code = generic ?? (specific ? toSnake(specific) : status === HttpStatus.BAD_REQUEST ? 'validation_error' : 'unknown_error');
      const details = generic && specific ? { ...payload, reason: toSnake(specific) } : payload;
      return { status, body: { code, message, details } };
    }

    // Errores del parser del cuerpo (express/body-parser): no son HttpException pero son errores del cliente.
    const parserError = toBodyParserError(exception);
    if (parserError) return parserError;

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const mapped = isInvalidText(exception) ? INVALID_TEXT : PRISMA_ERRORS[exception.code];
      if (mapped) return { status: mapped.status, body: { code: mapped.code, message: mapped.message, details: {} } };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { code: 'server_error', message: 'Error interno.', details: {} },
    };
  }
}

const GENERIC_CODES: Partial<Record<number, string>> = {
  [HttpStatus.UNAUTHORIZED]: 'unauthorized',
  [HttpStatus.FORBIDDEN]: 'forbidden',
  [HttpStatus.NOT_FOUND]: 'not_found',
  [HttpStatus.TOO_MANY_REQUESTS]: 'rate_limited',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'server_error',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'server_error',
};

const PRISMA_ERRORS: Record<string, { status: number; code: string; message: string }> = {
  P2002: { status: HttpStatus.CONFLICT, code: 'conflict', message: 'El recurso ya existe.' },
  P2003: { status: HttpStatus.BAD_REQUEST, code: 'invalid_reference', message: 'Referencia no válida.' },
  P2025: { status: HttpStatus.NOT_FOUND, code: 'not_found', message: 'Recurso no encontrado.' },
};

const INVALID_TEXT = { status: HttpStatus.BAD_REQUEST, code: 'invalid_characters', message: 'El texto contiene caracteres no admitidos.' };

/** PostgreSQL no admite el carácter nulo en un texto (22021): es un dato no válido del cliente, no un fallo interno. */
function isInvalidText(error: Prisma.PrismaClientKnownRequestError): boolean {
  const { driverAdapterError } = (error.meta ?? {}) as { driverAdapterError?: { cause?: { originalCode?: unknown } } };
  return driverAdapterError?.cause?.originalCode === '22021';
}

/** `PLAN_LIMIT_REACHED` → `plan_limit_reached`. */
function toSnake(code: string): string {
  return code.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

export const BODY_PARSER_ERRORS: Record<string, { code: string; message: string }> = {
  'entity.too.large': { code: 'payload_too_large', message: 'El cuerpo de la petición es demasiado grande.' },
  'entity.parse.failed': { code: 'invalid_json', message: 'El cuerpo de la petición no es JSON válido.' },
  'charset.unsupported': { code: 'unsupported_charset', message: 'Codificación no admitida.' },
  'encoding.unsupported': { code: 'unsupported_encoding', message: 'Codificación no admitida.' },
};

/** Traduce los errores de body-parser (413 cuerpo grande, 400 JSON mal formado…) sin exponer detalles. */
function toBodyParserError(exception: unknown): { status: number; body: { code: string; message: string; details: Record<string, unknown> } } | null {
  if (typeof exception !== 'object' || exception === null) return null;
  const { type, status, expose } = exception as { type?: unknown; status?: unknown; expose?: unknown };
  if (expose !== true || typeof status !== 'number' || status < 400 || status >= 500) return null;
  const known = typeof type === 'string' ? BODY_PARSER_ERRORS[type] : undefined;
  return {
    status,
    body: known ? { ...known, details: {} } : { code: 'bad_request', message: 'Petición no válida.', details: {} },
  };
}
