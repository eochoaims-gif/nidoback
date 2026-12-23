import { Logger } from '@nestjs/common';
import { maskEmail, SecurityEvents } from './security-events.service';

describe('SecurityEvents', () => {
  it('enmascara el correo', () => {
    expect(maskEmail('maja.keller@example.com')).toBe('m***@example.com');
  });

  it('escribe una línea JSON sin el correo completo ni saltos de línea inyectados', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const create = jest.fn().mockRejectedValue(new Error('sin base'));
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const events = new SecurityEvents({ securityAuditLog: { create } } as never);
    events.record('login_failed', { email: 'maja@example.com', ip: '1.2.3.4', detail: 'x\n{"event":"fake"}' });
    const line = warn.mock.calls[0][0] as string;
    expect(line).not.toContain('\n');
    expect(line).not.toContain('maja@example.com');
    expect(JSON.parse(line)).toMatchObject({ event: 'login_failed', email: 'm***@example.com', ip: '1.2.3.4' });
    // Un fallo de la base no interrumpe la petición ni se pierde: queda en el log.
    await events.onModuleDestroy();
    expect(create.mock.calls[0][0].data).toMatchObject({ event: 'login_failed', email: 'm***@example.com' });
    expect(error).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    error.mockRestore();
  });
});
