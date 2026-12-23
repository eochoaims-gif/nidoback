import { Transform } from 'class-transformer';

/** E.164: «+», prefijo de país y hasta 15 dígitos en total. */
export const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * Normaliza un teléfono a E.164. Admite espacios, guiones, puntos y paréntesis, el prefijo «00» y los números
 * suizos sin prefijo de país («079 123 45 67» → «+41791234567»). Devuelve el texto tal cual si no se puede
 * normalizar (la validación lo rechazará), y `null` si está vacío.
 */
export function normalizePhone(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // «+41 (0)79…»: el cero entre paréntesis solo se marca dentro del país.
  const international = /^(\+|00)/.test(trimmed) ? trimmed.replace(/\(0\)/, '') : trimmed;
  let compact = international.replace(/[\s.\-()/]/g, '');
  if (compact.startsWith('00')) compact = `+${compact.slice(2)}`;
  else if (/^0[1-9]\d{8}$/.test(compact)) compact = `+41${compact.slice(1)}`;
  return E164.test(compact) ? compact : trimmed;
}

/** Número con prefijo de país, el único formato que admiten los enlaces de WhatsApp; `null` si no se puede deducir. */
export function whatsappNumber(value: string): string | null {
  const phone = normalizePhone(value);
  return typeof phone === 'string' && E164.test(phone) ? phone : null;
}

export const NormalizePhone = () => Transform(({ value }: { value: unknown }) => normalizePhone(value));
