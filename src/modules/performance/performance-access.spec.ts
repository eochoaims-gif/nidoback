import { performanceAccess, visibleTotals } from './performance-access';

const plan = (id: string, over = {}) => ({ id, active: true, mode: 'monthly' as const, ...over });

describe('Estadísticas según el plan', () => {
  it('escalona los planes del catálogo', () => {
    expect(performanceAccess(plan('private', { mode: 'one_time' }))).toMatchObject({ plan: 'private', allowedDays: [7, 30], comparison: false, contactRate: false, daily: false });
    expect(performanceAccess(plan('starter'))).toMatchObject({ allowedDays: [7, 30, 90], comparison: true, daily: true, channels: false, propertyDaily: false });
    for (const id of ['business', 'enterprise']) expect(performanceAccess(plan(id))).toMatchObject({ allowedDays: [7, 30, 90, 365], channels: true, propertyDaily: true });
  });

  it('sin plan o con el plan archivado queda en lo básico', () => {
    expect(performanceAccess(null)).toMatchObject({ plan: null, allowedDays: [7, 30], comparison: false });
    expect(performanceAccess(plan('business', { active: false }))).toMatchObject({ plan: null, channels: false });
  });

  it('planes creados por administración: según la modalidad', () => {
    expect(performanceAccess(plan('verano')).contactRate).toBe(true);
    expect(performanceAccess(plan('verano', { mode: 'one_time' })).contactRate).toBe(false);
  });

  it('oculta los datos no incluidos', () => {
    const totals = { views: 10, contacts: 2, whatsapp: 1, phone: 1, email: 0, contactRate: 0.2 };
    expect(visibleTotals(totals, performanceAccess(null))).toEqual({ views: 10, contacts: 2, whatsapp: null, phone: null, email: null, contactRate: null });
    expect(visibleTotals(totals, performanceAccess(plan('starter')))).toMatchObject({ whatsapp: null, contactRate: 0.2 });
    expect(visibleTotals(totals, performanceAccess(plan('business')))).toEqual(totals);
  });
});
