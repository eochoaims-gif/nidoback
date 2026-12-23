import { PANORAMA_URL } from './virtual-tour.dto';

describe('PANORAMA_URL', () => {
  it.each(['https://cdn.nido.ch/sala.jpg', '/virtual-tour/demo/sala.jpg', 'http://localhost:4000/media/sala.jpg'])('acepta %s', (url) => {
    expect(PANORAMA_URL.test(url)).toBe(true);
  });

  it.each(['http://cdn.nido.ch/sala.jpg', '//otro.sitio/sala.jpg', '/\\otro.sitio/sala.jpg', 'http://localhost.otro.sitio/a.jpg', 'javascript:alert(1)', 'data:text/html,x'])(
    'rechaza %s',
    (url) => {
      expect(PANORAMA_URL.test(url)).toBe(false);
    },
  );
});
