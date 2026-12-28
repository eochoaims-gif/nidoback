/**
 * Seed idempotente:
 *  - Catálogo de planes (igual que el frontend).
 *  - Usuario administrador (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD).
 *  - Anunciante de DEMOSTRACIÓN verificado con las 9 propiedades ficticias del frontend
 *    (mismos ids "n001"… y slugs, para que los favoritos guardados en el navegador sigan funcionando).
 */
import 'dotenv/config';
import { AdvertiserKind, MediaKind, Operation, PrismaClient, PropertyStatus, PropertyType, Role, VerificationStatus } from '../src/generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import demoProperties from './seed-data/demo-properties.json';
import { DEFAULT_PLANS } from '../src/modules/plans/plan-defaults';
import { toCreateData } from '../src/modules/properties/property-record';
import { pgPoolConfig } from '../src/prisma/pg-pool-config';

type DemoProperty = (typeof demoProperties)[number] & { floor?: number; adminFee?: number; lotArea?: number };

if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL (revise .env).');
const { pool, schema } = pgPoolConfig(process.env.DATABASE_URL);
const prisma = new PrismaClient({ adapter: new PrismaPg(pool, schema ? { schema } : undefined) });
const hash = (password: string) => argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });

async function seedPlans(): Promise<void> {
  for (const plan of DEFAULT_PLANS) {
    const data = { ...plan, featureKeys: [...plan.featureKeys] };
    await prisma.plan.upsert({ where: { id: plan.id }, create: data, update: {} });
  }
  console.log(`✔ ${DEFAULT_PLANS.length} planes`);
}

async function seedAdmin(): Promise<void> {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password || password.length < 12) {
    console.warn('⚠ Administrador omitido: defina SEED_ADMIN_EMAIL y SEED_ADMIN_PASSWORD (mín. 12 caracteres).');
    return;
  }
  await prisma.user.upsert({
    where: { email },
    create: { email, name: 'Administración Nido', passwordHash: await hash(password), role: Role.ADMIN },
    update: { role: Role.ADMIN },
  });
  console.log(`✔ Administrador ${email}`);
}

async function seedDemoCatalog(): Promise<void> {
  const email = 'demo-anunciante@nido.example';
  // Sin SEED_DEMO_PASSWORD la cuenta existe pero nadie puede iniciar sesión con ella.
  const password = process.env.SEED_DEMO_PASSWORD || randomBytes(24).toString('base64url');
  const owner = await prisma.user.upsert({
    where: { email },
    create: {
      email,
      name: 'Anunciante de demostración',
      passwordHash: await hash(password),
      role: Role.ADVERTISER,
      intent: 'publicar',
      advertiser: {
        create: {
          kind: AdvertiserKind.agency,
          companyName: 'Nido Demo',
          legalName: 'Nido Demo',
          representativeName: 'Anunciante de demostración',
          contactEmail: email,
          acceptedDeclaration: true,
          verificationStatus: VerificationStatus.approved,
          submittedAt: new Date(),
          planId: 'business',
          planSelectedAt: new Date(),
          history: { create: [{ status: VerificationStatus.in_review, note: 'submitted' }, { status: VerificationStatus.approved, note: 'approved' }] },
        },
      },
    },
    update: {},
  });

  for (const [index, raw] of (demoProperties as DemoProperty[]).entries()) {
    const operation = raw.operation as Operation;
    const data = {
      slug: raw.slug,
      status: PropertyStatus.published,
      title: raw.title,
      operation,
      propertyType: raw.type as PropertyType,
      salePrice: operation === Operation.venta ? raw.price : null,
      rentPrice: operation === Operation.arriendo ? raw.price : null,
      adminFee: raw.adminFee ?? null,
      city: raw.city,
      neighborhood: raw.neighborhood,
      latitude: raw.latitude,
      longitude: raw.longitude,
      contactName: raw.contact.name,
      contactEmail: raw.contact.email,
      contactPhone: raw.contact.phone,
      whatsappPhone: raw.contact.whatsapp,
      area: raw.area,
      lotArea: raw.lotArea ?? null,
      bedrooms: raw.bedrooms,
      bathrooms: raw.bathrooms,
      parking: raw.parking,
      floor: raw.floor ?? null,
      yearBuilt: raw.year,
      description: raw.description,
      highlights: raw.highlights,
      amenities: raw.amenities,
      surroundings: raw.surroundings,
      badge: raw.badge ?? null,
      featured: raw.featured,
      // Fechas escalonadas para que el orden "recientes" sea determinista.
      publishedAt: new Date(Date.UTC(2026, 0, 1 + index)),
    };
    await prisma.property.upsert({
      where: { id: raw.id },
      create: {
        id: raw.id,
        ...toCreateData(data),
        owner: { connect: { id: owner.id } },
        media: { create: raw.images.map((url, position) => ({ kind: MediaKind.image, position, externalUrl: url })) },
      },
      update: {},
    });
  }
  console.log(`✔ ${demoProperties.length} propiedades de demostración (ficticias)`);
}

/**
 * Anunciante de PRUEBA para el equipo (opcional): particular, verificación ya aprobada y plan Starter
 * (10 anuncios activos), sin anuncios. Solo son datos: sus anuncios pasan por las mismas reglas
 * (completitud, cupo del plan, moderación de un administrador).
 * Se crea si se definen SEED_TEST_ADVERTISER_EMAIL y SEED_TEST_ADVERTISER_PASSWORD; no sobrescribe una cuenta existente,
 * salvo para dar por confirmado su correo: así puede enviar anuncios a revisión sin recibir el enlace.
 */
async function seedTestAdvertiser(): Promise<void> {
  const email = process.env.SEED_TEST_ADVERTISER_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_TEST_ADVERTISER_PASSWORD;
  if (!email || !password) {
    console.log('· Anunciante de prueba omitido (defina SEED_TEST_ADVERTISER_EMAIL y SEED_TEST_ADVERTISER_PASSWORD).');
    return;
  }
  if (password.length < 12) {
    console.warn('⚠ Anunciante de prueba omitido: SEED_TEST_ADVERTISER_PASSWORD necesita al menos 12 caracteres.');
    return;
  }
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    const { count } = await prisma.user.updateMany({ where: { id: existing.id, role: Role.ADVERTISER, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
    console.log(`= Anunciante de prueba ${email} ya existe (${count ? 'correo confirmado' : 'sin cambios'})`);
    return;
  }
  const name = 'Anunciante de Prueba';
  await prisma.user.create({
    data: {
      email,
      name,
      passwordHash: await hash(password),
      role: Role.ADVERTISER,
      emailVerifiedAt: new Date(),
      intent: 'publicar',
      advertiser: {
        create: {
          kind: AdvertiserKind.owner,
          legalName: name,
          contactEmail: email,
          phone: '+41 44 000 00 00',
          canton: 'ZH',
          acceptedDeclaration: true,
          verificationStatus: VerificationStatus.approved,
          submittedAt: new Date(),
          planId: 'starter',
          planSelectedAt: new Date(),
          history: { create: [{ status: VerificationStatus.in_review, note: 'submitted' }, { status: VerificationStatus.approved, note: 'approved' }] },
        },
      },
    },
  });
  console.log(`✔ Anunciante de prueba ${email} (verificado, plan Starter, sin anuncios)`);
}

async function main(): Promise<void> {
  await seedPlans();
  await seedAdmin();
  await seedDemoCatalog();
  await seedTestAdvertiser();
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
