import type { Prisma } from '../../generated/prisma/client';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIME_ZONE = 'Europe/Zurich';
const DAY_MS = 24 * 60 * 60 * 1000;

/** Medianoche en Suiza del día indicado (el cambio de hora ocurre a la 01:00 UTC, después de medianoche). */
function startOfSwissDay(utcMidnight: Date): Date {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, timeZoneName: 'longOffset' })
    .formatToParts(utcMidnight)
    .find((part) => part.type === 'timeZoneName')!.value; // GMT+01:00
  const [, sign, hours, minutes] = /GMT([+-])(\d{2}):(\d{2})/.exec(name) ?? ['', '+', '00', '00'];
  const offset = (Number(hours) * 60 + Number(minutes)) * 60_000 * (sign === '-' ? -1 : 1);
  return new Date(utcMidnight.getTime() - offset);
}

const SWISS_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Día en Suiza (`AAAA-MM-DD`) de un instante. */
export function swissDay(date: Date): string {
  return SWISS_DAY.format(date);
}

/** Suma días naturales a un `AAAA-MM-DD`. */
export function addDays(day: string, amount: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + amount * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Inicio de un rango. `AAAA-MM-DD` = comienzo de ese día en Suiza; una fecha con hora se usa tal cual.
 */
export function rangeStart(value: string): Date {
  return DATE_ONLY.test(value) ? startOfSwissDay(new Date(`${value}T00:00:00Z`)) : new Date(value);
}

/** Final inclusivo de un rango: con `AAAA-MM-DD` abarca el día completo en Suiza. */
export function rangeEnd(value: string): Prisma.DateTimeFilter {
  if (!DATE_ONLY.test(value)) return { lte: new Date(value) };
  return { lt: startOfSwissDay(new Date(new Date(`${value}T00:00:00Z`).getTime() + DAY_MS)) };
}
