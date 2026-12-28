import { Operation } from '../../../generated/prisma/client';
import type { FullProperty } from '../property-record';
import { rulesOf } from './property-type.rules';

/** Mínimo de imágenes para enviar a revisión (el catálogo público muestra galería). */
export const MIN_IMAGES_FOR_REVIEW = 1;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Códigos de campo incompletos, alineados con `getPropertyStepErrors` del frontend. */
export const SUBMISSION_ISSUES = [
  'propertyType', 'title', 'salePrice', 'rentPrice', 'contactName', 'contactEmail',
  'area', 'lotArea', 'yearBuilt', 'description', 'address', 'city', 'mapPoint', 'images',
] as const;
export type SubmissionIssue = (typeof SUBMISSION_ISSUES)[number];

type SubmissionInput = Pick<
  FullProperty,
  'operation' | 'propertyType' | 'title' | 'salePrice' | 'rentPrice' | 'contactName' | 'contactEmail' |
  'area' | 'yearBuilt' | 'description' | 'address' | 'city' | 'latitude' | 'longitude'
> & Partial<Pick<FullProperty, 'lotArea'>>;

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
  const { requiredArea } = rulesOf(property.propertyType);
  if (!positive(property[requiredArea] ?? null)) issues.push(requiredArea);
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
