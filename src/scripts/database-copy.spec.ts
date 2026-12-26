import { sortByDependencies } from './database-copy';

describe('sortByDependencies', () => {
  it('coloca cada tabla después de las que referencia', () => {
    const order = sortByDependencies(['Media', 'Property', 'User'], [
      { from: 'Media', to: 'Property' },
      { from: 'Property', to: 'User' },
      { from: 'Media', to: 'User' },
    ]);
    expect(order).toEqual(['User', 'Property', 'Media']);
  });

  it('sin tablas o sin referencias conserva el orden', () => {
    expect(sortByDependencies([], [])).toEqual([]);
    expect(sortByDependencies(['A', 'B'], [])).toEqual(['A', 'B']);
  });

  it('una tabla puede referenciarse a sí misma', () => {
    expect(sortByDependencies(['A'], [{ from: 'A', to: 'A' }])).toEqual(['A']);
  });

  it('avisa si las referencias son circulares en vez de bloquearse', () => {
    expect(() => sortByDependencies(['A', 'B', 'C'], [{ from: 'A', to: 'B' }, { from: 'B', to: 'A' }])).toThrow(/circulares.*A, B/);
  });
});
