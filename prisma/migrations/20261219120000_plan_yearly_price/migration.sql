-- Precio anual opcional de los planes mensuales (aditivo, sin datos que migrar).
ALTER TABLE "Plan" ADD COLUMN "yearlyPriceCHF" INTEGER;
