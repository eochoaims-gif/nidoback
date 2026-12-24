import { Locale, NotificationType } from '../../generated/prisma/client';
import { notificationText } from './notification-texts';
import { CATEGORY_TYPES, categoryOf } from './notifications.dto';

/** Existen en el modelo, pero ninguna función los envía todavía. */
const WITHOUT_PUSH_TEXT: NotificationType[] = ['inquiry_received', 'billing_payment_failed', 'billing_plan_expiring'];
const SENT = Object.values(NotificationType).filter((type) => !WITHOUT_PUSH_TEXT.includes(type));

describe('Textos de las notificaciones push', () => {
  it.each(Object.values(Locale))('todos los tipos tienen texto propio en %s', (locale) => {
    const texts = SENT.map((type) => ({ type, ...notificationText(locale, type, { propertyTitle: 'Ático' }) }));
    for (const { type, title, body } of texts) {
      expect([type, title === 'Nido', body === '']).toEqual([type, false, false]);
      expect(body).not.toContain('{property}');
    }
    expect(new Set(texts.map((text) => text.title)).size).toBe(texts.length);
  });

  it('cada idioma está traducido', () => {
    for (const type of SENT) {
      expect(new Set(Object.values(Locale).map((locale) => notificationText(locale, type, null).title)).size).toBe(Object.values(Locale).length);
    }
  });

  it('muestra el título tal como lo escribió el anunciante', () => {
    for (const propertyTitle of ['Casa «Sol» $& $1', "L'appart $$ d'été", '<b>x</b>', '{property}']) {
      expect(notificationText('es', 'property_reported', { propertyTitle }).body).toContain(`«${propertyTitle}»`);
    }
  });

  it('no falla sin título', () => {
    expect(notificationText('es', 'property_reported', null).body).toContain('«»');
  });

  it('todos los tipos pertenecen a una sola categoría', () => {
    const all = Object.values(CATEGORY_TYPES).flat();
    expect([...all].sort()).toEqual(Object.values(NotificationType).sort());
    expect(categoryOf('report_upheld')).toBe('properties');
  });
});
