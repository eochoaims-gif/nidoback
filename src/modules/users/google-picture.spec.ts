import { googlePictureUrl } from './google-picture';

describe('googlePictureUrl', () => {
  it('pide la foto al tamaño que se guarda', () => {
    expect(googlePictureUrl('https://lh3.googleusercontent.com/a/AbC=s96-c')).toBe('https://lh3.googleusercontent.com/a/AbC=s512-c');
    expect(googlePictureUrl('https://lh3.googleusercontent.com/a/AbC')).toBe('https://lh3.googleusercontent.com/a/AbC');
  });

  it.each([
    'http://lh3.googleusercontent.com/a', 'https://googleusercontent.com.atacante.example/a', 'https://atacantegoogleusercontent.com/a',
    'https://lh3.googleusercontent.com:8443/a', 'https://u:p@lh3.googleusercontent.com/a', 'https://127.0.0.1/a', 'file:///etc/passwd', 'no es una url', '',
  ])('no admite %s', (url) => expect(googlePictureUrl(url)).toBeNull());
});
