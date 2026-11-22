-- CreateEnum
CREATE TYPE "Rol" AS ENUM ('USUARIO_FINAL', 'OPERADOR', 'ADMINISTRADOR');

-- Sequence starts beyond existing TX IDs. nextval is safe across concurrent writers.
CREATE SEQUENCE transaccion_seq;
SELECT setval('transaccion_seq',
  GREATEST(COALESCE((SELECT MAX(substring(id from '^TX-([0-9]+)$')::bigint) FROM transacciones), 0) + 1, 1), false);
CREATE FUNCTION next_transaccion_id() RETURNS text LANGUAGE sql AS $$
  SELECT 'TX-' || lpad(n::text, GREATEST(7, length(n::text)), '0') FROM (SELECT nextval('transaccion_seq') AS n) s;
$$;

-- AlterTable
ALTER TABLE "clientes" ADD COLUMN     "dataset_key" TEXT,
ADD COLUMN     "lease_token" TEXT,
ADD COLUMN     "lease_until" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "comercios" ADD COLUMN     "dataset_key" TEXT;

-- AlterTable
ALTER TABLE "transacciones" ADD COLUMN     "actor_id" TEXT,
ADD COLUMN     "error_analisis" TEXT,
ADD COLUMN     "fila_importacion" INTEGER,
ADD COLUMN     "importacion_id" UUID,
ADD COLUMN     "intento_token" TEXT,
ADD COLUMN     "solicitar_analisis" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "id" SET DEFAULT next_transaccion_id();

-- AlterTable
ALTER TABLE "predicciones" ADD COLUMN     "reglas_activadas" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "resultado" TEXT NOT NULL DEFAULT 'Sin alerta',
ADD COLUMN     "umbral_aplicado" DOUBLE PRECISION NOT NULL DEFAULT 0.5;

-- CreateTable
CREATE TABLE "usuarios" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "rol" "Rol" NOT NULL DEFAULT 'USUARIO_FINAL',
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "cliente_id" UUID,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reglas" (
    "id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "parametros" JSONB NOT NULL,
    "severidad" TEXT NOT NULL,
    "activa" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "reglas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "configuracion" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "umbral" DOUBLE PRECISION NOT NULL DEFAULT 0.5,

    CONSTRAINT "configuracion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "versiones_modelo" (
    "version" TEXT NOT NULL,
    "activa" BOOLEAN NOT NULL DEFAULT false,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "versiones_modelo_pkey" PRIMARY KEY ("version")
);

-- CreateTable
CREATE TABLE "casos" (
    "id" UUID NOT NULL,
    "transaccion_id" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'Abierto',
    "resolucion" TEXT,
    "comentario" TEXT,
    "operador_id" TEXT,
    "revisado_en" TIMESTAMPTZ(3),
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "casos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auditoria" (
    "id" UUID NOT NULL,
    "actor_id" TEXT NOT NULL,
    "accion" TEXT NOT NULL,
    "elemento" TEXT NOT NULL,
    "detalles" JSONB NOT NULL DEFAULT '{}',
    "fecha" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "importaciones" (
    "id" UUID NOT NULL,
    "actor_id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL DEFAULT 'app',
    "estado" TEXT NOT NULL DEFAULT 'pendiente',
    "total" INTEGER NOT NULL,
    "procesadas" INTEGER NOT NULL DEFAULT 0,
    "rechazadas" INTEGER NOT NULL DEFAULT 0,
    "errores" JSONB NOT NULL DEFAULT '[]',
    "archivo_hash" TEXT,
    "desplazamiento_dias" INTEGER,
    "creado_en" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "importaciones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_cliente_id_key" ON "usuarios"("cliente_id");

-- CreateIndex
CREATE UNIQUE INDEX "casos_transaccion_id_key" ON "casos"("transaccion_id");

-- CreateIndex
CREATE INDEX "casos_estado_idx" ON "casos"("estado");

-- CreateIndex
CREATE INDEX "auditoria_fecha_idx" ON "auditoria"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "importaciones_archivo_hash_key" ON "importaciones"("archivo_hash");

-- CreateIndex
CREATE UNIQUE INDEX "clientes_dataset_key_key" ON "clientes"("dataset_key");

-- CreateIndex
CREATE UNIQUE INDEX "comercios_dataset_key_key" ON "comercios"("dataset_key");

-- CreateIndex
CREATE INDEX "transacciones_estado_analisis_solicitar_analisis_fecha_hora_idx" ON "transacciones"("estado_analisis", "solicitar_analisis", "fecha_hora");

-- AddForeignKey
ALTER TABLE "transacciones" ADD CONSTRAINT "transacciones_importacion_id_fkey" FOREIGN KEY ("importacion_id") REFERENCES "importaciones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "casos" ADD CONSTRAINT "casos_transaccion_id_fkey" FOREIGN KEY ("transaccion_id") REFERENCES "transacciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve existing predictions without silently reclassifying them using new defaults.
UPDATE predicciones SET resultado = CASE WHEN puntaje_riesgo >= 0.5 THEN 'Sospechosa' ELSE 'Sin alerta' END;
UPDATE transacciones SET solicitar_analisis = false WHERE origen = 'dataset'
  OR EXISTS (SELECT 1 FROM predicciones p WHERE p.transaccion_id = transacciones.id);
UPDATE transacciones SET estado_analisis = 'analizada'
  WHERE EXISTS (SELECT 1 FROM predicciones p WHERE p.transaccion_id = transacciones.id);
-- uuid generated by PostgreSQL; UUID function is supported by Supabase PostgreSQL.
INSERT INTO casos (id, transaccion_id)
  SELECT gen_random_uuid(), transaccion_id FROM predicciones WHERE resultado = 'Sospechosa';
INSERT INTO configuracion (id, umbral) VALUES (1, 0.5);
CREATE UNIQUE INDEX modelo_unico_activo ON versiones_modelo ((activa)) WHERE activa = true;
ALTER TABLE configuracion ADD CONSTRAINT umbral_valido CHECK (id = 1 AND umbral >= 0 AND umbral <= 1);
ALTER TABLE predicciones ADD CONSTRAINT puntaje_valido CHECK (puntaje_riesgo >= 0 AND puntaje_riesgo <= 1) NOT VALID;
ALTER TABLE predicciones ADD CONSTRAINT resultado_valido CHECK (resultado IN ('Sospechosa', 'Sin alerta'));
ALTER TABLE transacciones ADD CONSTRAINT monto_valido CHECK (monto > 0 AND monto <= 500000000) NOT VALID;
ALTER TABLE casos ADD CONSTRAINT resolucion_valida CHECK (
  (estado = 'Abierto' AND resolucion IS NULL AND revisado_en IS NULL)
  OR (estado = 'Cerrado' AND resolucion IN ('Fraude confirmado', 'Falso positivo')
      AND length(trim(comentario)) > 0 AND operador_id IS NOT NULL AND revisado_en IS NOT NULL));
-- Defense against reopening even outside the API.
CREATE FUNCTION impedir_reapertura() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado = 'Cerrado' THEN RAISE EXCEPTION 'Caso cerrado inmutable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER caso_cerrado_inmutable BEFORE UPDATE ON casos FOR EACH ROW EXECUTE FUNCTION impedir_reapertura();
