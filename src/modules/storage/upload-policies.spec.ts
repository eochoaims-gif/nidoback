import { UploadPolicies, type UploadRules } from './upload-policies';

const policies = Object.entries(UploadPolicies) as [string, UploadRules][];
const admitsImages = ([, { allowed }]: [string, UploadRules]) => Object.keys(allowed).some((type) => type.startsWith('image/'));

describe('UploadPolicies', () => {
  it.each(policies.filter(admitsImages))('%s guarda las imágenes en WebP', (_name, policy) => {
    expect(policy.imageOutput?.format).toBe('webp');
  });

  it('las imágenes de anuncios, perfiles y documentos están entre las comprobadas', () => {
    expect(policies.filter(admitsImages).map(([name]) => name).sort()).toEqual(['avatar', 'propertyImage', 'verificationDocument']);
  });
});
