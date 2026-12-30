-- Acceso con Google y foto de perfil. No destructiva: columnas nuevas opcionales y contraseña opcional.
ALTER TABLE "User"
  ALTER COLUMN "passwordHash" DROP NOT NULL,
  ADD COLUMN "googleSub" TEXT;

CREATE UNIQUE INDEX "User_googleSub_key" ON "User"("googleSub");

ALTER TABLE "StoredFile" ADD COLUMN "avatarOfId" TEXT;

CREATE UNIQUE INDEX "StoredFile_avatarOfId_key" ON "StoredFile"("avatarOfId");

ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_avatarOfId_fkey"
  FOREIGN KEY ("avatarOfId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
