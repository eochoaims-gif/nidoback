import { AdvertiserKind } from '../../generated/prisma/client';
import { getVerificationIssues, requiredDocuments, type VerificationInput } from './verification.policy';

const base: VerificationInput = {
  kind: AdvertiserKind.owner,
  fields: {
    legalName: 'Maja Keller', contactEmail: 'maja@example.com', phone: '', canton: 'ZH', companyName: '',
    companyUid: '', website: '', representativeName: '', representativeRole: '',
  },
  documents: { identity: true, representation: false, company_registry: false, company_authority: false },
  acceptedDeclaration: true,
};

describe('verification.policy', () => {
  it('acepta un particular completo', () => {
    expect(getVerificationIssues(base)).toEqual({});
  });

  it('exige empresa, representante y documentos a una inmobiliaria', () => {
    const issues = getVerificationIssues({ ...base, kind: AdvertiserKind.agency });
    expect(issues).toEqual({
      companyName: 'companyNameRequired',
      representativeName: 'representativeNameRequired',
      documents: 'documentsIncomplete',
    });
  });

  it('lista los documentos por tipo de anunciante', () => {
    expect(requiredDocuments(AdvertiserKind.representative)).toEqual(['identity', 'representation']);
    expect(requiredDocuments(null)).toEqual([]);
  });
});
