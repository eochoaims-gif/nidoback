import { BadRequestException } from '@nestjs/common';
import { ParsePropertyIdPipe } from './parse-property-id.pipe';

describe('ParsePropertyIdPipe', () => {
  const pipe = new ParsePropertyIdPipe();

  it.each(['3f2b8c1e-4a5d-4e6f-8a9b-0c1d2e3f4a5b', 'n001', 'demo_property-9'])('acepta %s', (id) => {
    expect(pipe.transform(id)).toBe(id);
  });

  it.each(['', '-n001', '../etc/passwd', 'n001 OR 1=1', 'a'.repeat(65), '%00', 'ñ001'])('rechaza %p', (id) => {
    expect(() => pipe.transform(id)).toThrow(BadRequestException);
  });

  it('rechaza valores que no son texto', () => {
    expect(() => pipe.transform(undefined)).toThrow(BadRequestException);
  });
});
