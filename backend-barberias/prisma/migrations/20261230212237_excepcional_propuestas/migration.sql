-- DropForeignKey
ALTER TABLE "divisiones_administrativas" DROP CONSTRAINT "divisiones_administrativas_padre_fkey";

-- DropForeignKey
ALTER TABLE "propuestas_horario_base" DROP CONSTRAINT "propuestas_horario_base_barbero_fkey";

-- DropForeignKey
ALTER TABLE "propuestas_horario_base" DROP CONSTRAINT "propuestas_horario_base_resolutor_fkey";

-- DropForeignKey
ALTER TABLE "propuestas_horario_base" DROP CONSTRAINT "propuestas_horario_base_sede_fkey";

-- DropForeignKey
ALTER TABLE "reservas" DROP CONSTRAINT "reservas_cliente_id_fkey";

-- DropForeignKey
ALTER TABLE "servicios" DROP CONSTRAINT "servicios_categoria_id_fkey";

-- DropForeignKey
ALTER TABLE "solicitudes_antecedente" DROP CONSTRAINT "solicitudes_antecedente_cliente_fkey";

-- DropForeignKey
ALTER TABLE "solicitudes_antecedente" DROP CONSTRAINT "solicitudes_antecedente_resolutor_fkey";

-- DropForeignKey
ALTER TABLE "solicitudes_antecedente" DROP CONSTRAINT "solicitudes_antecedente_sede_fkey";

-- DropForeignKey
ALTER TABLE "solicitudes_antecedente" DROP CONSTRAINT "solicitudes_antecedente_solicitante_fkey";

-- DropForeignKey
ALTER TABLE "solicitudes_servicio_barbero" DROP CONSTRAINT "solicitudes_servicio_barbero_barbero_fkey";

-- DropForeignKey
ALTER TABLE "solicitudes_servicio_barbero" DROP CONSTRAINT "solicitudes_servicio_barbero_resolutor_fkey";

-- DropForeignKey
ALTER TABLE "solicitudes_servicio_barbero" DROP CONSTRAINT "solicitudes_servicio_barbero_sede_fkey";

-- DropForeignKey
ALTER TABLE "solicitudes_servicio_barbero" DROP CONSTRAINT "solicitudes_servicio_barbero_servicio_fkey";

-- DropIndex
DROP INDEX "idx_respaldo_eliminacion_at";

-- AlterTable
ALTER TABLE "propuestas_horario" ADD COLUMN     "barberia_id" UUID,
ADD COLUMN     "nota" TEXT,
ADD COLUMN     "payload" JSONB,
ALTER COLUMN "reserva_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "solicitudes_antecedente" ALTER COLUMN "creado_at" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "idx_propuestas_horario_barberia" ON "propuestas_horario"("barberia_id");

-- CreateIndex
CREATE INDEX "idx_respaldo_eliminacion_at" ON "respaldo_eliminacion"("eliminado_at");

-- AddForeignKey
ALTER TABLE "divisiones_administrativas" ADD CONSTRAINT "divisiones_administrativas_padre_id_fkey" FOREIGN KEY ("padre_id") REFERENCES "divisiones_administrativas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servicios" ADD CONSTRAINT "servicios_categoria_id_fkey" FOREIGN KEY ("categoria_id") REFERENCES "categorias_servicio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_servicio_barbero" ADD CONSTRAINT "solicitudes_servicio_barbero_barberia_id_fkey" FOREIGN KEY ("barberia_id") REFERENCES "barberias"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_servicio_barbero" ADD CONSTRAINT "solicitudes_servicio_barbero_barbero_id_fkey" FOREIGN KEY ("barbero_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_servicio_barbero" ADD CONSTRAINT "solicitudes_servicio_barbero_resuelto_por_fkey" FOREIGN KEY ("resuelto_por") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_servicio_barbero" ADD CONSTRAINT "solicitudes_servicio_barbero_servicio_id_fkey" FOREIGN KEY ("servicio_id") REFERENCES "servicios_barbero"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "propuestas_horario_base" ADD CONSTRAINT "propuestas_horario_base_barberia_id_fkey" FOREIGN KEY ("barberia_id") REFERENCES "barberias"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "propuestas_horario_base" ADD CONSTRAINT "propuestas_horario_base_barbero_id_fkey" FOREIGN KEY ("barbero_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "propuestas_horario_base" ADD CONSTRAINT "propuestas_horario_base_resuelto_por_fkey" FOREIGN KEY ("resuelto_por") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservas" ADD CONSTRAINT "reservas_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_antecedente" ADD CONSTRAINT "solicitudes_antecedente_barberia_id_fkey" FOREIGN KEY ("barberia_id") REFERENCES "barberias"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_antecedente" ADD CONSTRAINT "solicitudes_antecedente_solicitante_id_fkey" FOREIGN KEY ("solicitante_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_antecedente" ADD CONSTRAINT "solicitudes_antecedente_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_antecedente" ADD CONSTRAINT "solicitudes_antecedente_resuelto_por_fkey" FOREIGN KEY ("resuelto_por") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "idx_servicios_categoria" RENAME TO "servicios_categoria_id_idx";
