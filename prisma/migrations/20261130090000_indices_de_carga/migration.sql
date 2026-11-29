-- Con miles de toques por dia, el tope diario por premio se calcula contando participaciones por premio y fecha.
CREATE INDEX "participations_prizeId_createdAt_idx" ON "participations"("prizeId", "createdAt");
