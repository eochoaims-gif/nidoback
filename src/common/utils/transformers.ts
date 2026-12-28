import { Transform } from 'class-transformer';

/** "a,b,c" o ["a","b"] → ["a","b","c"] (parámetros de consulta en CSV, como el frontend). */
export const CsvToArray = () =>
  Transform(({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') return undefined;
    const raw = Array.isArray(value) ? value.join(',') : String(value);
    const items = raw.split(',').map((item) => item.trim()).filter(Boolean);
    return [...new Set(items)];
  });

/** "1" | "true" → true. */
export const QueryBoolean = () =>
  Transform(({ value }: { value: unknown }) => value === true || value === '1' || value === 'true');

export const Trim = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

/** Recorta los espacios; un texto vacío equivale a quitarlo. */
export const TrimToNull = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value));

/** Solo "true" o "false": cualquier otro valor se deja igual para que `@IsBoolean()` lo rechace. */
export const StrictQueryBoolean = () =>
  Transform(({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value));
