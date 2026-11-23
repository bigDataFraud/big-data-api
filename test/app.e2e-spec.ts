import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from '../shared/prisma/prisma.service';
import { configureApp } from '../src/configure-app';
import { randomUUID } from 'node:crypto';
import type { Usuario } from '../generated/prisma/client';
import { TokenService } from '@nestjs/authentication';
import { createClientSchema } from '../src/common/schemas';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;
  const users = new Map<string, Usuario>();
  const cases = new Map<string, Record<string, unknown>>();
  const findMany = jest.fn().mockResolvedValue([]);
  const db = {
    usuario: {
      create: jest.fn().mockImplementation(({ data }) => {
        if ([...users.values()].some((u) => u.email === data.email))
          throw { code: 'P2002' };
        const u = { id: randomUUID(), clienteId: null, activo: true, ...data };
        users.set(u.id, u);
        return u;
      }),
      findUnique: jest
        .fn()
        .mockImplementation(
          ({ where }) =>
            users.get(where.id) ??
            [...users.values()].find((u) => u.email === where.email) ??
            null,
        ),
      findUniqueOrThrow: jest
        .fn()
        .mockImplementation(({ where }) => users.get(where.id)),
    },
    comercio: {
      findMany,
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    transaccion: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany,
      count: jest.fn().mockResolvedValue(0),
    },
    auditoria: { create: jest.fn() },
    cliente: {
      create: jest.fn().mockImplementation(({ data }) => ({
        id: randomUUID(),
        nombre: data.nombre,
        apellido: data.apellido,
        lat: data.lat,
        long: data.long,
      })),
    },
    caso: {
      findUnique: jest
        .fn()
        .mockImplementation(({ where }) => cases.get(where.id) ?? null),
      findUniqueOrThrow: jest
        .fn()
        .mockImplementation(({ where }) => cases.get(where.id)),
      updateMany: jest.fn().mockImplementation(({ where, data }) => {
        const row = cases.get(where.id);
        if (!row || row.estado !== where.estado) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
    $transaction: (v: unknown) =>
      typeof v === 'function' ? v(db) : Promise.all(v as Promise<unknown>[]),
    $disconnect: jest.fn(),
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(db)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });
  it('sin Bearer obtiene 401; perfil inválido no llega al controlador', async () => {
    await request(app.getHttpServer()).get('/auth/me').expect(401);
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', 'Bearer invalid')
      .expect(401);
  });
  it('registro no permite escalada de rol ni asociación enviada por el cliente', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'test@example.com',
        password: 'password-for-test-only',
        rol: 'ADMINISTRADOR',
      })
      .expect(400);
    const r = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'test@example.com',
        password: 'password-for-test-only',
      })
      .expect(201);
    expect(r.body).toMatchObject({ rol: 'USUARIO_FINAL', clienteId: null });
    expect(r.body.passwordHash).toBeUndefined();
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: 'test@example.com',
        password: 'password-for-test-only',
      })
      .expect(409);
  });
  it('login real Argon2 + JWT, /me y CORS para Next.js', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'none@example.com', password: 'wrong-password' })
      .expect(401);
    const r = await request(app.getHttpServer())
      .post('/auth/login')
      .send({
        email: 'test@example.com',
        password: 'password-for-test-only',
      })
      .expect(200);
    token = r.body.accessToken;
    expect(token.split('.')).toHaveLength(3);
    const me = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .set('Origin', 'http://localhost:3001')
      .expect(200);
    expect(me.headers['access-control-allow-origin']).toBe(
      'http://localhost:3001',
    );
    // The DB mock returns the full user; presentation must still remove the hash.
    expect(me.body.passwordHash).toBeUndefined();
  });
  it('usuario sin cliente obtiene error claro y no accede a admin ni casos', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const r = await request(app.getHttpServer())
      .post('/transacciones')
      .set(auth)
      .send({
        monto: 245.8,
        comercioId: randomUUID(),
      })
      .expect(400);
    expect(r.body.message).toContain('CLIENTE_NO_ASOCIADO');
    await request(app.getHttpServer())
      .get('/admin/usuarios')
      .set(auth)
      .expect(403);
    await request(app.getHttpServer()).get('/casos').set(auth).expect(403);
    await request(app.getHttpServer())
      .post('/transacciones')
      .set(auth)
      .send({ monto: 0, comercioId: randomUUID() })
      .expect(400);
  });
  it('crear cliente exige administrador, valida datos y devuelve solo campos públicos', async () => {
    const body = {
      nombre: ' Ana ',
      apellido: 'Ejemplo',
      genero: 'F',
      ocupacion: 'Docente',
      fechaNacimiento: '1990-05-20',
      ciudad: 'Bogotá',
      estado: 'Bogotá D.C.',
      lat: 4.711,
      long: -74.0721,
    };
    const auth = { Authorization: `Bearer ${token}` };
    await request(app.getHttpServer())
      .post('/admin/clientes')
      .send(body)
      .expect(401);
    await request(app.getHttpServer())
      .post('/admin/clientes')
      .set(auth)
      .send(body)
      .expect(403);
    const user = [...users.values()][0];
    user.rol = 'ADMINISTRADOR';
    try {
      for (const invalid of [
        { ...body, lat: 91 },
        { ...body, nombre: ' ' },
        { ...body, fechaNacimiento: '2025-02-30' },
        { ...body, fechaNacimiento: '2999-01-01' },
        { ...body, datasetKey: 'injected' },
        { ...body, genero: null },
      ]) {
        await request(app.getHttpServer())
          .post('/admin/clientes')
          .set(auth)
          .send(invalid)
          .expect(400);
      }
      expect(db.cliente.create).not.toHaveBeenCalled();
      const response = await request(app.getHttpServer())
        .post('/admin/clientes')
        .set(auth)
        .send(body)
        .expect(201);
      expect(response.body).toEqual({
        id: expect.any(String),
        nombre: 'Ana',
        apellido: 'Ejemplo',
        lat: body.lat,
        long: body.long,
      });
      expect(db.cliente.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            ...createClientSchema.parse(body),
            fechaNacimiento: new Date('1990-05-20T00:00:00Z'),
          },
        }),
      );
      expect(db.auditoria.create).toHaveBeenCalledWith({
        data: {
          actorId: user.id,
          accion: 'cliente.creacion',
          elemento: response.body.id,
          detalles: {},
        },
      });
    } finally {
      user.rol = 'USUARIO_FINAL';
    }
  });
  it('roles se recargan desde BD, no desde claims; solo operador cierra casos', async () => {
    const user = [...users.values()][0];
    user.rol = 'ADMINISTRADOR';
    await request(app.getHttpServer())
      .post(`/casos/${randomUUID()}/cerrar`)
      .set('Authorization', `Bearer ${token}`)
      .send({ resolucion: 'Falso positivo', comentario: 'revisado' })
      .expect(403);
    user.rol = 'USUARIO_FINAL';
  });
  it('aislamiento HTTP: otro cliente no puede leer ni reanalizar el recurso', async () => {
    const owner = [...users.values()][0];
    owner.clienteId = randomUUID();
    const row = {
      id: 'TX-0000001',
      clienteId: owner.clienteId,
      estadoAnalisis: 'error',
      monto: '245.80',
      fechaHora: new Date('2020-11-22T04:59:59Z'),
      etiquetaDataset: true,
      idOrigen: 'private',
      prediccion: null,
      caso: null,
    };
    db.transaccion.findFirst.mockImplementation(({ where }) =>
      Promise.resolve(
        where.clienteId === owner.clienteId && where.id === row.id ? row : null,
      ),
    );
    const other = {
      ...owner,
      id: randomUUID(),
      email: 'otro@example.com',
      clienteId: randomUUID(),
    };
    users.set(other.id, other);
    const otherToken = (await app.get(TokenService).issue(other.id))
      .accessToken;
    const own = await request(app.getHttpServer())
      .get('/transacciones/TX-0000001')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(own.body.fechaHora).toBe('2020-11-21T23:59:59.000-05:00');
    expect(own.body.etiquetaDataset).toBeUndefined();
    await request(app.getHttpServer())
      .get('/transacciones/TX-0000001')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .post('/transacciones/TX-0000001/reanalizar')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
  });
  it('detalle expone la decisión por reglas sin puntaje inventado ni payload interno', async () => {
    const owner = [...users.values()][0];
    db.transaccion.findFirst.mockResolvedValueOnce({
      id: 'TX-REGLAS',
      clienteId: owner.clienteId,
      estadoAnalisis: 'analizada',
      prediccion: {
        transaccionId: 'TX-REGLAS',
        origenDecision: 'reglas',
        resultado: 'Sospechosa',
        puntajeRiesgo: null,
        versionModelo: null,
        umbralAplicado: null,
        peticionModelo: null,
        reglasActivadas: [{ id: 'r', severidad: 'critica' }],
      },
      caso: { id: 'case', estado: 'Abierto' },
    });
    const response = await request(app.getHttpServer())
      .get('/transacciones/TX-REGLAS')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(response.body.prediccion).toEqual({
      transaccionId: 'TX-REGLAS',
      origenDecision: 'reglas',
      resultado: 'Sospechosa',
      puntajeRiesgo: null,
      versionModelo: null,
      umbralAplicado: null,
      reglasActivadas: [{ id: 'r', severidad: 'critica' }],
    });
    expect(response.body.caso.estado).toBe('Abierto');
  });
  it('multipart real valida campo y estructura CSV antes de crear trabajo', async () => {
    await request(app.getHttpServer())
      .post('/transacciones/importaciones')
      .set('Authorization', `Bearer ${token}`)
      .attach('archivo', Buffer.from('monto\n1\n'), 'bad.csv')
      .expect(400);
    await request(app.getHttpServer())
      .post('/transacciones/importaciones')
      .set('Authorization', `Bearer ${token}`)
      .attach('otro', Buffer.from('monto\n1\n'), 'bad.csv')
      .expect(400);
  });
  it('dos cierres HTTP concurrentes producen un éxito y un conflicto sin reapertura', async () => {
    const operator = [...users.values()][0];
    operator.rol = 'OPERADOR';
    const id = randomUUID();
    cases.set(id, {
      id,
      transaccionId: 'TX-0000001',
      estado: 'Abierto',
      resolucion: null,
    });
    try {
      const close = () =>
        request(app.getHttpServer())
          .post(`/casos/${id}/cerrar`)
          .set('Authorization', `Bearer ${token}`)
          .send({ resolucion: 'Falso positivo', comentario: 'Revisado' });
      const results = await Promise.all([close(), close()]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      expect(cases.get(id)).toMatchObject({
        estado: 'Cerrado',
        operadorId: operator.id,
        comentario: 'Revisado',
      });
    } finally {
      operator.rol = 'USUARIO_FINAL';
    }
  });
  it('Swagger publica rutas de integración y health no requiere Python', async () => {
    const r = await request(app.getHttpServer()).get('/docs-json').expect(200);
    expect(r.body.paths['/transacciones'].post).toBeDefined();
    const prediction = r.body.components.schemas.Prediction.properties;
    expect(prediction.origenDecision.enum).toEqual(['modelo', 'reglas']);
    for (const field of ['puntajeRiesgo', 'versionModelo', 'umbralAplicado']) {
      expect(prediction[field].nullable).toBe(true);
    }
    expect(
      r.body.paths['/transacciones/importaciones'].post.requestBody.content[
        'multipart/form-data'
      ],
    ).toBeDefined();
    await request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  afterAll(async () => {
    await app.close();
  });
});
