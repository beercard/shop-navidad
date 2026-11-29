-- Registro con nombre, apellido y DNI; tope diario de entrega por premio.
ALTER TABLE "participants" ADD COLUMN "firstName" TEXT,
ADD COLUMN "lastName" TEXT,
ADD COLUMN "dni" TEXT,
ADD COLUMN "dniHash" TEXT,
ADD COLUMN "adultConfirmedAt" TIMESTAMP(3);

CREATE INDEX "participants_campaignId_shoppingId_dniHash_idx" ON "participants"("campaignId", "shoppingId", "dniHash");

ALTER TABLE "prizes" ADD COLUMN "dailyLimit" INTEGER;
