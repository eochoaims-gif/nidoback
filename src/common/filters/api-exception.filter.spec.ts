import { ArgumentsHost, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { ApiExceptionFilter } from './api-exception.filter';

function run(exception: unknown) {
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }), getRequest: () => ({ method: 'GET', path: '/api/v1/x' }) }) } as unknown as ArgumentsHost;
  new ApiExceptionFilter().catch(exception, host);
  return { status: status.mock.calls[0]?.[0 as never], body: json.mock.calls[0]?.[0 as never] };
}

describe('ApiExceptionFilter', () => {
  it('usa el formato { error: { code, message, details } } con códigos en snake_case', () => {
    const { status, body } = run(new UnprocessableEntityException({ code: 'PLAN_LIMIT_REACHED', message: 'Límite', limit: 3 }));
    expect(status).toBe(422);
    expect(body).toEqual({ error: { code: 'plan_limit_reached', message: 'Límite', details: { limit: 3 } } });
  });

  it('usa códigos genéricos en 403/404 y guarda el motivo', () => {
    expect(run(new NotFoundException({ code: 'PROPERTY_NOT_FOUND', message: 'x' })).body.error).toMatchObject({
      code: 'not_found', details: { reason: 'property_not_found' },
    });
    expect(run(new ForbiddenException()).body.error.code).toBe('forbidden');
  });

  it.each(['P2039', 'P2010'])('un carácter nulo es un dato no válido, no un error interno (%s)', (code) => {
    const meta = (originalCode: string) => ({ driverAdapterError: { cause: { originalCode } } });
    const error = (originalCode?: string) =>
      new Prisma.PrismaClientKnownRequestError('interno', { code, clientVersion: 'x', meta: originalCode ? meta(originalCode) : undefined });
    expect(run(error('22021'))).toMatchObject({ status: 400, body: { error: { code: 'invalid_characters' } } });
    // Cualquier otro error de la base sigue siendo interno.
    expect(run(error('53300')).status).toBe(500);
    expect(run(error()).status).toBe(500);
  });

  it('no expone detalles de errores inesperados', () => {
    const { status, body } = run(new Error('secreto interno'));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secreto');
  });

  it.each([
    [{ type: 'entity.too.large', status: 413, expose: true }, 413, 'payload_too_large'],
    [{ type: 'entity.parse.failed', status: 400, expose: true }, 400, 'invalid_json'],
  ])('traduce errores del parser del cuerpo sin devolver 500', (error, expected, code) => {
    const { status, body } = run(Object.assign(new Error('raw'), error));
    expect(status).toBe(expected);
    expect(body.error.code).toBe(code);
    expect(JSON.stringify(body)).not.toContain('raw');
  });

  it('un error con expose=false sigue siendo un 500 genérico', () => {
    const { status, body } = run(Object.assign(new Error('secreto interno'), { status: 400, expose: false }));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secreto');
  });
});
