/**
 * Copia el catálogo de DEMOSTRACIÓN del frontend a prisma/seed-data/demo-properties.json.
 * Uso: pnpm exec tsx scripts/extract-demo-properties.ts ../nido-marketplace/src/lib/properties.ts
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

async function main(): Promise<void> {
  const source = process.argv[2];
  if (!source) throw new Error('Indique la ruta de src/lib/properties.ts del frontend.');
  const module = (await import(pathToFileURL(resolve(source)).href)) as { properties: unknown[] };
  const target = resolve(__dirname, '../prisma/seed-data/demo-properties.json');
  writeFileSync(target, `${JSON.stringify(module.properties, null, 2)}\n`);
  console.log(`${module.properties.length} propiedades → ${target}`);
}

void main();
