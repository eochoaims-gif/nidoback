-- Enlaces de un solo uso para eliminar la cuenta desde el correo. Solo se guarda el hash del token.
CREATE TABLE "AccountDeletionToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenVersion" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountDeletionToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AccountDeletionToken_tokenHash_key" ON "AccountDeletionToken"("tokenHash");
CREATE INDEX "AccountDeletionToken_userId_createdAt_idx" ON "AccountDeletionToken"("userId", "createdAt");
CREATE INDEX "AccountDeletionToken_expiresAt_idx" ON "AccountDeletionToken"("expiresAt");

ALTER TABLE "AccountDeletionToken" ADD CONSTRAINT "AccountDeletionToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AccountDeletionToken" ENABLE ROW LEVEL SECURITY;
