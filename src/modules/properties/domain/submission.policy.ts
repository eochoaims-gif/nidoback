import { Operation, type Property } from '../../../generated/prisma/client';

/** Mínimo de imágenes para enviar a revisión (el catálogo público muestra galería). */
export const MIN_IMAGES_FOR_REVIEW = 1;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Códigos de campo incompletos, alineados con `getPropertyStepErrors` del frontend. */
export type SubmissionIssue =
  | 'propertyType' | 'title' | 'salePrice' | 'rentPrice' | 'contactName' | 'contactEmail'
  | 'area' | 'yearBuilt' | 'description' | 'address' | 'city' | 'mapPoint' | 'images';

type SubmissionInput = Pick<
  Property,
  'operation' | 'propertyType' | 'title' | 'salePrice' | 'rentPrice' | 'contactName' | 'contactEmail' |
  'area' | 'yearBuilt' | 'description' | 'address' | 'city' | 'latitude' | 'longitude'
>;

/** Reglas de completitud de un anuncio antes de la moderación. */
export function getSubmissionIssues(property: SubmissionInput, imageCount: number, now = new Date()): SubmissionIssue[] {
  const issues: SubmissionIssue[] = [];
  const positive = (value: number | null) => value !== null && value > 0;

  if (!property.propertyType) issues.push('propertyType');
  if (!property.title.trim()) issues.push('title');
  if (property.operation !== Operation.arriendo && !positive(property.salePrice)) issues.push('salePrice');
  if (property.operation !== Operation.venta && !positive(property.rentPrice)) issues.push('rentPrice');
  if (!property.contactName.trim()) issues.push('contactName');
  if (!EMAIL_PATTERN.test(property.contactEmail.trim())) issues.push('contactEmail');
  if (!positive(property.area)) issues.push('area');
  if (property.yearBuilt !== null && (property.yearBuilt < 1800 || property.yearBuilt > now.getFullYear())) issues.push('yearBuilt');
  if (property.description.trim().length < 20) issues.push('description');
  if (!property.address.trim()) issues.push('address');
  if (!property.city.trim()) issues.push('city');
  if (property.latitude === null || property.longitude === null) issues.push('mapPoint');
  if (imageCount < MIN_IMAGES_FOR_REVIEW) issues.push('images');
  return issues;
}

/** Porcentaje de completitud (13 comprobaciones). */
export function getCompletionPercentage(issues: readonly SubmissionIssue[]): number {
  const total = 13;
  return Math.round(((total - Math.min(issues.length, total)) / total) * 100);
}
