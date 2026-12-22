-- Anuncio detenido por administración: distinto de `paused`, que es la pausa del propio anunciante.
-- No destructiva: solo añade un valor al enum.
ALTER TYPE "PropertyStatus" ADD VALUE IF NOT EXISTS 'suspended' AFTER 'paused';
