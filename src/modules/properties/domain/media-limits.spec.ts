import { mediaLimit } from './media-limits';

describe('mediaLimit', () => {
  it.each([
    ['sin plan', null, 3],
    ['plan sin valor propio', { videosPerListing: null }, 3],
    ['menos que el general', { videosPerListing: 1 }, 1],
    ['más que el general', { videosPerListing: 8 }, 8],
    ['plan sin vídeos', { videosPerListing: 0 }, 0],
  ])('vídeos: %s', (_name, plan, expected) => expect(mediaLimit('video', plan)).toBe(expected));

  it('el plan no cambia las fotos ni los documentos', () => {
    expect([mediaLimit('image', { videosPerListing: 1 }), mediaLimit('document', { videosPerListing: 1 })]).toEqual([30, 10]);
  });
});
