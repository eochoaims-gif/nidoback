import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';
import { initErrorReporting, isErrorReportingEnabled, reportError, scrubEvent } from './error-reporting';

jest.mock('@sentry/node', () => ({
  init: jest.fn(),
  captureException: jest.fn(),
  withScope: (fn: (scope: { setContext: jest.Mock }) => void) => fn({ setContext: jest.fn() }),
}));

describe('error-reporting', () => {
  beforeEach(() => jest.clearAllMocks());

  it('sin SENTRY_DSN no se activa ni envía nada', () => {
    expect(initErrorReporting({})).toBe(false);
    reportError(new Error('x'));
    expect(Sentry.init).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('con SENTRY_DSN se activa sin datos personales y envía los errores', () => {
    expect(initErrorReporting({ SENTRY_DSN: 'https://k@o0.ingest.sentry.io/1', NODE_ENV: 'production' })).toBe(true);
    expect(isErrorReportingEnabled()).toBe(true);
    expect(Sentry.init).toHaveBeenCalledWith(expect.objectContaining({ environment: 'production', tracesSampleRate: 0, dataCollection: expect.objectContaining({ userInfo: false, cookies: false, httpBodies: [] }) }));
    const error = new Error('fallo');
    reportError(error, { method: 'GET', path: '/api/v1/plans' });
    expect(Sentry.captureException).toHaveBeenCalledWith(error);
  });

  it('elimina cookies, cuerpo, Authorization e IP del evento', () => {
    const event = scrubEvent({
      type: undefined,
      request: {
        url: 'https://api/x',
        cookies: { nido_refresh: 's' },
        data: { password: 'p' },
        query_string: 'token=t',
        headers: { Authorization: 'Bearer t', Cookie: 'a=b', 'X-Forwarded-For': '1.2.3.4', 'user-agent': 'UA' },
      },
      user: { id: 'u1', email: 'a@b.c', ip_address: '1.2.3.4' },
    } as ErrorEvent);
    expect(event.request).toEqual({ url: 'https://api/x', headers: { 'user-agent': 'UA' } });
    expect(event.user).toEqual({ id: 'u1' });
  });
});
