-- Resultado de cada aviso de pago y avisos sin pedido. No destructiva. Los avisos ya guardados eran de pedidos: `applied`.
-- CreateEnum
CREATE TYPE "PaymentEventResult" AS ENUM ('applied', 'ignored', 'mismatch', 'unmatched');

-- AlterTable
ALTER TABLE "PaymentEvent" ADD COLUMN     "repeats" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reportedOrderId" TEXT,
ADD COLUMN     "result" "PaymentEventResult" NOT NULL DEFAULT 'applied',
ALTER COLUMN "orderId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "PaymentEvent_receivedAt_idx" ON "PaymentEvent"("receivedAt");

-- CreateIndex
CREATE INDEX "PaymentEvent_result_receivedAt_idx" ON "PaymentEvent"("result", "receivedAt");


-- El valor lo pone siempre la API.
ALTER TABLE "PaymentEvent" ALTER COLUMN "result" DROP DEFAULT;
