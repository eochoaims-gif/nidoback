import { AdvertiserKind, DocumentKind, VerificationStatus } from '../../generated/prisma/client';

/** Port de `getVerificationFieldErrors` y `requiredDemoDocuments` (src/lib/advertiser-onboarding.ts). */
export const ADVERTISER_FIELDS = [
  'legalName', 'contactEmail', 'phone', 'canton', 'companyName', 'companyUid', 'website', 'representativeName', 'representativeRole',
] as const;
export type AdvertiserField = (typeof ADVERTISER_FIELDS)[number];

export type VerificationErrorField = AdvertiserField | 'kind' | 'documents' | 'declaration';
export type VerificationIssue =
  | 'kindRequired' | 'companyNameRequired' | 'representativeNameRequired' | 'legalNameRequired'
  | 'contactEmailInvalid' | 'documentsIncomplete' | 'declarationRequired';

export interface VerificationInput {
  kind: AdvertiserKind | null;
  fields: Record<AdvertiserField, string>;
  documents: Record<DocumentKind, boolean>;
  acceptedDeclaration: boolean;
}

/** Estados en los que el anunciante puede modificar su solicitud. */
export const EDITABLE_VERIFICATION_STATUSES: readonly VerificationStatus[] = [
  VerificationStatus.not_started, VerificationStatus.draft, VerificationStatus.changes_requested, VerificationStatus.rejected,
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function requiredDocuments(kind: AdvertiserKind | null): DocumentKind[] {
  if (kind === AdvertiserKind.agency) return [DocumentKind.company_registry, DocumentKind.identity, DocumentKind.company_authority];
  if (kind === AdvertiserKind.representative) return [DocumentKind.identity, DocumentKind.representation];
  if (kind === AdvertiserKind.owner) return [DocumentKind.identity];
  return [];
}

export function getVerificationIssues(state: VerificationInput): Partial<Record<VerificationErrorField, VerificationIssue>> {
  const issues: Partial<Record<VerificationErrorField, VerificationIssue>> = {};
  if (!state.kind) issues.kind = 'kindRequired';
  if (state.kind === AdvertiserKind.agency) {
    if (!state.fields.companyName.trim()) issues.companyName = 'companyNameRequired';
    if (!state.fields.representativeName.trim()) issues.representativeName = 'representativeNameRequired';
  } else if (state.kind && !state.fields.legalName.trim()) {
    issues.legalName = 'legalNameRequired';
  }
  if (!EMAIL_PATTERN.test(state.fields.contactEmail.trim())) issues.contactEmail = 'contactEmailInvalid';
  if (requiredDocuments(state.kind).some((document) => !state.documents[document])) issues.documents = 'documentsIncomplete';
  if (!state.acceptedDeclaration) issues.declaration = 'declarationRequired';
  return issues;
}
