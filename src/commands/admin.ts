import * as argon2 from 'argon2';
import { z } from 'zod';
import { PrismaService } from '../../shared/prisma/prisma.service';

async function main() {
  const email = z.email().parse(process.env.ADMIN_EMAIL).toLowerCase();
  const password = z
    .string()
    .min(16)
    .max(128)
    .parse(process.env.ADMIN_PASSWORD);
  const db = new PrismaService();
  try {
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(8675310)`;
      if (await tx.usuario.count({ where: { rol: 'ADMINISTRADOR' } })) {
        throw new Error(
          'Ya existe un administrador; use la API administrativa',
        );
      }
      const user = await tx.usuario.create({
        data: { email, passwordHash, rol: 'ADMINISTRADOR' },
      });
      await tx.auditoria.create({
        data: {
          actorId: 'sistema:bootstrap',
          accion: 'administrador.creacion',
          elemento: user.id,
        },
      });
    });
    console.log('Administrador inicial creado');
  } finally {
    await db.$disconnect();
  }
}
void main().catch(() => {
  console.error(
    'No se pudo crear administrador. Revise variables, unicidad y conectividad.',
  );
  process.exitCode = 1;
});
