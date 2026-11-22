-- CreateEnum
CREATE TYPE "Genero" AS ENUM ('M', 'F');

-- CreateEnum
CREATE TYPE "CanalTransaccion" AS ENUM ('en_linea', 'punto_de_venta', 'otro');

-- CreateEnum
CREATE TYPE "OrigenTransaccion" AS ENUM ('dataset', 'manual', 'csv', 'generador');

-- CreateEnum
CREATE TYPE "EstadoAnalisis" AS ENUM ('pendiente', 'analizada', 'error');

-- CreateTable
CREATE TABLE "clientes" (
    "id" UUID NOT NULL,
    "auth_user_id" UUID,
    "nombre" TEXT NOT NULL,
    "apellido" TEXT NOT NULL,
    "genero" "Genero" NOT NULL,
    "ocupacion" TEXT NOT NULL,
    "fecha_nacimiento" DATE NOT NULL,
    "ciudad" TEXT NOT NULL,
    "estado" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "long" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "clientes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comercios" (
    "id" UUID NOT NULL,
    "nombre" TEXT NOT NULL,
    "categoria" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "long" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "comercios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transacciones" (
    "id" TEXT NOT NULL,
    "cliente_id" UUID NOT NULL,
    "comercio_id" UUID NOT NULL,
    "monto" DECIMAL(15,2) NOT NULL,
    "fecha_hora" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "categoria" TEXT NOT NULL,
    "canal" "CanalTransaccion" NOT NULL,
    "origen" "OrigenTransaccion" NOT NULL,
    "estado_analisis" "EstadoAnalisis" NOT NULL DEFAULT 'pendiente',
    "etiqueta_dataset" BOOLEAN,
    "id_origen" TEXT,

    CONSTRAINT "transacciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "predicciones" (
    "transaccion_id" TEXT NOT NULL,
    "puntaje_riesgo" DOUBLE PRECISION NOT NULL,
    "version_modelo" TEXT NOT NULL,
    "peticion_modelo" JSONB NOT NULL,
    "fecha_analisis" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "predicciones_pkey" PRIMARY KEY ("transaccion_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clientes_auth_user_id_key" ON "clientes"("auth_user_id");

-- CreateIndex
CREATE INDEX "transacciones_cliente_id_fecha_hora_idx" ON "transacciones"("cliente_id", "fecha_hora");

-- CreateIndex
CREATE INDEX "transacciones_cliente_id_categoria_fecha_hora_idx" ON "transacciones"("cliente_id", "categoria", "fecha_hora");

-- CreateIndex
CREATE UNIQUE INDEX "transacciones_origen_id_origen_key" ON "transacciones"("origen", "id_origen");

-- AddForeignKey
ALTER TABLE "transacciones" ADD CONSTRAINT "transacciones_cliente_id_fkey" FOREIGN KEY ("cliente_id") REFERENCES "clientes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transacciones" ADD CONSTRAINT "transacciones_comercio_id_fkey" FOREIGN KEY ("comercio_id") REFERENCES "comercios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "predicciones" ADD CONSTRAINT "predicciones_transaccion_id_fkey" FOREIGN KEY ("transaccion_id") REFERENCES "transacciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
