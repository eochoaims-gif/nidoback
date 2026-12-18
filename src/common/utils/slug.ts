import { randomBytes } from 'node:crypto';

/** Slug estable y legible: "Villa Arce, Zürich" → "villa-arce-zurich-k3f9a2". */
export function createSlug(text: string): string {
  const base = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/g, '');
  const suffix = randomBytes(4).toString('hex').slice(0, 6);
  return base ? `${base}-${suffix}` : `propiedad-${suffix}`;
}
