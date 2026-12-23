import { addDays, swissDay } from '../../common/utils/date-range';
import { daysOf, isComparable, periodOf, toTotals } from './performance-period';

describe('Periodo de rendimiento', () => {
  it('usa el día de Suiza, también al cambiar de día y de hora', () => {
    expect(swissDay(new Date('2026-12-23T22:59:59Z'))).toBe('2026-12-23');
    expect(swissDay(new Date('2026-12-23T23:00:00Z'))).toBe('2026-12-24');
    expect(swissDay(new Date('2026-07-01T22:00:00Z'))).toBe('2026-07-02');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
  });

  it('incluye hoy y compara con el periodo anterior de igual duración', () => {
    const period = periodOf(7, new Date('2026-12-23T12:00:00Z'));
    expect(period).toMatchObject({ from: '2026-12-17', to: '2026-12-23', previousFrom: '2026-12-10', previousTo: '2026-12-16' });
    expect(daysOf(period)).toHaveLength(7);
    expect(daysOf(period).at(-1)).toBe('2026-12-23');
  });

  it('solo compara si el periodo anterior se midió entero', () => {
    const period = periodOf(7, new Date('2026-12-23T12:00:00Z'));
    expect([isComparable(period, null), isComparable(period, '2026-12-11'), isComparable(period, '2026-12-10')]).toEqual([false, false, true]);
  });

  it('la tasa es null sin visitas', () => {
    expect(toTotals(null)).toEqual({ views: 0, contacts: 0, whatsapp: 0, phone: 0, email: 0, contactRate: null });
    expect(toTotals({ views: 3, contacts: 1 }).contactRate).toBe(0.3333);
  });
});
