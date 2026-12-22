import { rangeEnd, rangeStart } from './date-range';

describe('rangos de fechas (hora suiza)', () => {
  it('un día sin hora empieza a medianoche en Suiza, en invierno y en verano', () => {
    expect(rangeStart('2026-01-15').toISOString()).toBe('2026-01-14T23:00:00.000Z');
    expect(rangeStart('2026-07-15').toISOString()).toBe('2026-07-14T22:00:00.000Z');
  });

  it('el final incluye el día completo, también el del cambio de hora', () => {
    expect(rangeEnd('2026-01-15')).toEqual({ lt: new Date('2026-01-15T23:00:00.000Z') });
    // 29-03-2026: el día dura 23 horas.
    expect(rangeStart('2026-03-29').toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(rangeEnd('2026-03-29')).toEqual({ lt: new Date('2026-03-29T22:00:00.000Z') });
  });

  it('una fecha con hora se usa tal cual', () => {
    expect(rangeStart('2026-01-15T10:00:00Z').toISOString()).toBe('2026-01-15T10:00:00.000Z');
    expect(rangeEnd('2026-01-15T10:00:00Z')).toEqual({ lte: new Date('2026-01-15T10:00:00.000Z') });
  });
});
