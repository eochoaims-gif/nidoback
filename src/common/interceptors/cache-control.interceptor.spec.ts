import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of } from 'rxjs';
import { Public } from '../decorators/public.decorator';
import { CacheControlInterceptor } from './cache-control.interceptor';

class PrivateController {
  privateRoute() {}
  @Public()
  publicRoute() {}
}

@Public()
class PublicController {
  route() {}
}

function run(controller: new () => object, method: string, type = 'http') {
  const setHeader = jest.fn();
  const handler = (controller.prototype as Record<string, () => void>)[method];
  const context = {
    getType: () => type,
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getResponse: () => ({ setHeader }) }),
  } as unknown as ExecutionContext;
  const result = of('respuesta');
  const returned = new CacheControlInterceptor(new Reflector()).intercept(context, { handle: () => result });
  expect(returned).toBe(result);
  return Object.fromEntries(setHeader.mock.calls as [string, string][]);
}

describe('CacheControlInterceptor', () => {
  it('ruta autenticada: nadie guarda la respuesta', () => {
    expect(run(PrivateController, 'privateRoute')).toEqual({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  });

  it('ruta pública dentro de un controlador privado: hay que revalidar', () => {
    expect(run(PrivateController, 'publicRoute')).toEqual({ 'Cache-Control': 'no-cache' });
  });

  it('controlador público: hay que revalidar', () => {
    expect(run(PublicController, 'route')).toEqual({ 'Cache-Control': 'no-cache' });
  });

  it('fuera de HTTP no toca la respuesta', () => {
    expect(run(PrivateController, 'privateRoute', 'ws')).toEqual({});
  });
});
