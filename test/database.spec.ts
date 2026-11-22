import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

describe('Migraciones en PostgreSQL aislado (PGlite)', () => {
  let db: PGlite;
  const client = randomUUID();
  const merchant = randomUUID();
  const insert = `INSERT INTO transacciones (cliente_id,comercio_id,monto,fecha_hora,categoria,canal,origen)
    VALUES ('${client}','${merchant}',100,'2026-11-21T23:59:59-05:00','home','otro','manual') RETURNING id`;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(
      readFileSync(
        'prisma/migrations/20261121235214_init/migration.sql',
        'utf8',
      ),
    );
    await db.exec(`INSERT INTO clientes (id,nombre,apellido,genero,ocupacion,fecha_nacimiento,ciudad,estado,lat,long)
      VALUES ('${client}','Sintético','Prueba','M','test','1990-01-01','test','test',1,1);
      INSERT INTO comercios (id,nombre,categoria,lat,long) VALUES ('${merchant}','Test','home',1,1);
      INSERT INTO transacciones (id,cliente_id,comercio_id,monto,categoria,canal,origen)
      VALUES ('TX-0000042','${client}','${merchant}',1,'home','otro','manual');
      INSERT INTO predicciones (transaccion_id,puntaje_riesgo,version_modelo,peticion_modelo)
      VALUES ('TX-0000042',0.9,'legacy','{}');`);
    await db.exec(
      readFileSync(
        'prisma/migrations/20261122000000_fraud_backend/migration.sql',
        'utf8',
      ),
    );
  }, 30000);
  afterAll(async () => {
    await db.close();
  });
  it('migra datos existentes y continúa secuencia sin colisiones', async () => {
    const r = await db.query<{ id: string }>(insert);
    expect(r.rows[0].id).toBe('TX-0000043');
    const migrated = await db.query<{
      estado_analisis: string;
      resultado: string;
    }>(
      `SELECT t.estado_analisis,p.resultado FROM transacciones t JOIN predicciones p ON t.id=p.transaccion_id WHERE t.id='TX-0000042'`,
    );
    expect(migrated.rows[0]).toEqual({
      estado_analisis: 'analizada',
      resultado: 'Sospechosa',
    });
    expect((await db.query('SELECT * FROM casos')).rows).toHaveLength(1);
  });
  it('IDs únicos con múltiples solicitudes', async () => {
    const rows = await Promise.all(
      Array.from({ length: 20 }, () => db.query<{ id: string }>(insert)),
    );
    expect(new Set(rows.map((r) => r.rows[0].id)).size).toBe(20);
  });
  it('protege montos, umbral y versión activa en BD', async () => {
    await expect(db.exec(insert.replace('100,', '0,'))).rejects.toThrow();
    await expect(
      db.exec('UPDATE configuracion SET umbral=1.1'),
    ).rejects.toThrow();
    await db.exec(
      "INSERT INTO versiones_modelo (version,activa) VALUES ('1',true)",
    );
    await expect(
      db.exec(
        "INSERT INTO versiones_modelo (version,activa) VALUES ('2',true)",
      ),
    ).rejects.toThrow();
  });
  it('una predicción y un caso máximo; cierre no se reabre', async () => {
    await expect(
      db.exec(
        "INSERT INTO predicciones (transaccion_id,puntaje_riesgo,version_modelo,peticion_modelo) VALUES ('TX-0000042',0.8,'1','{}')",
      ),
    ).rejects.toThrow();
    await expect(
      db.exec(
        `INSERT INTO casos (id,transaccion_id) VALUES ('${randomUUID()}','TX-0000042')`,
      ),
    ).rejects.toThrow();
    const close = `UPDATE casos SET estado='Cerrado', resolucion='Falso positivo',
      comentario='revisado', operador_id='operador', revisado_en=now() WHERE transaccion_id='TX-0000042' AND estado='Abierto' RETURNING id`;
    const results = await Promise.all([db.query(close), db.query(close)]);
    expect(results.map((r) => r.rows.length).sort((a, b) => a - b)).toEqual([0, 1]);
    await expect(
      db.exec(
        "UPDATE casos SET estado='Abierto' WHERE transaccion_id='TX-0000042'",
      ),
    ).rejects.toThrow();
  });
  it('fallo parcial revierte estado, predicción y caso juntos', async () => {
    const t = (await db.query<{ id: string }>(insert)).rows[0].id;
    await db.exec('BEGIN');
    await db.query(
      "UPDATE transacciones SET estado_analisis='analizada' WHERE id=$1",
      [t],
    );
    await db.query(
      "INSERT INTO predicciones(transaccion_id,puntaje_riesgo,version_modelo,peticion_modelo,resultado) VALUES ($1,0.9,'1','{}','Sospechosa')",
      [t],
    );
    // Simulate a failure after prediction creation but before successful case/audit completion.
    await expect(
      db.query(
        "INSERT INTO casos(id,transaccion_id,estado,resolucion) VALUES ($1,$2,'Cerrado','Falso positivo')",
        [randomUUID(), t],
      ),
    ).rejects.toThrow();
    await db.exec('ROLLBACK');
    expect(
      (
        await db.query<{ estado_analisis: string }>(
          'SELECT estado_analisis FROM transacciones WHERE id=$1',
          [t],
        )
      ).rows[0].estado_analisis,
    ).toBe('pendiente');
    expect(
      (
        await db.query('SELECT * FROM predicciones WHERE transaccion_id=$1', [
          t,
        ])
      ).rows,
    ).toHaveLength(0);
    expect(
      (await db.query('SELECT * FROM casos WHERE transaccion_id=$1', [t])).rows,
    ).toHaveLength(0);
  });
  it('timestamptz y filtro por día de Colombia', async () => {
    const r = await db.query<{
      total: number;
    }>(`SELECT count(*)::int AS total FROM transacciones
      WHERE fecha_hora >= '2026-11-21T00:00:00-05:00' AND fecha_hora < '2026-11-22T00:00:00-05:00'`);
    expect(r.rows[0].total).toBeGreaterThanOrEqual(21);
    const ties =
      await db.query(`SELECT id FROM transacciones WHERE fecha_hora < '2026-11-21T23:59:59-05:00'
      AND id <> 'TX-0000042'`);
    expect(ties.rows).toHaveLength(0);
  });
});
