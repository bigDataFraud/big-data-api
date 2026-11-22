import {
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Module,
  Post,
  Body,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import {
  AuthenticationModule,
  AuthenticationRegistry,
  CurrentUser,
  JwtBearerProvider,
  Public,
  TokenService,
} from '@nestjs/authentication';
import type { JwtClaims } from '@nestjs/authentication';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { PrismaModule } from '../../shared/prisma/prisma.module';
import { envs } from '../config/envs';
import { credentialsSchema } from '../common/schemas';
import type { z } from 'zod';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

export type Actor = {
  id: string;
  email: string;
  rol: 'USUARIO_FINAL' | 'OPERADOR' | 'ADMINISTRADOR';
  clienteId: string | null;
};
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: Actor;
    refreshTokens: false;
  }
}
export const Roles = (...roles: Actor['rol'][]) => SetMetadata('roles', roles);
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride<Actor['rol'][] | undefined>(
      'roles',
      [context.getHandler(), context.getClass()],
    );
    if (!roles) return true;
    const user = context.switchToHttp().getRequest<{ user?: Actor }>().user;
    if (!user || !roles.includes(user.rol))
      throw new ForbiddenException('Rol no autorizado');
    return true;
  }
}
@Injectable()
export class JwtAuth extends JwtBearerProvider<Actor> {
  constructor(
    private readonly db: PrismaService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }
  async validate({ sub }: JwtClaims) {
    if (!sub) return null;
    const user = await this.db.usuario.findUnique({ where: { id: sub } });
    return user?.activo
      ? {
          id: user.id,
          email: user.email,
          rol: user.rol,
          clienteId: user.clienteId,
        }
      : null;
  }
}
@Injectable()
export class AuthService {
  private readonly dummy = argon2.hash(randomBytes(32), {
    type: argon2.argon2id,
  });
  constructor(
    private readonly db: PrismaService,
    private readonly tokens: TokenService,
  ) {}
  async register(body: z.infer<typeof credentialsSchema>) {
    const passwordHash = await argon2.hash(body.password, {
      type: argon2.argon2id,
    });
    return this.db.$transaction(async (tx) => {
      const user = await tx.usuario.create({
        data: { email: body.email, passwordHash, rol: 'USUARIO_FINAL' },
      });
      await tx.auditoria.create({
        data: {
          actorId: user.id,
          accion: 'usuario.registro',
          elemento: user.id,
        },
      });
      return { id: user.id, email: user.email, rol: user.rol, clienteId: null };
    });
  }
  async login(body: z.infer<typeof credentialsSchema>) {
    const user = await this.db.usuario.findUnique({
      where: { email: body.email },
    });
    const valid = await argon2.verify(
      user?.passwordHash ?? (await this.dummy),
      body.password,
    );
    if (!valid || !user?.activo)
      throw new UnauthorizedException('Credenciales inválidas');
    const issued = await this.tokens.issue(user.id, { method: 'password' });
    return {
      accessToken: issued.accessToken,
      expiresIn: envs.jwtTtlSeconds,
      tokenType: 'Bearer',
    };
  }
  async me(actor: Actor) {
    const user = await this.db.usuario.findUniqueOrThrow({
      where: { id: actor.id },
      select: {
        id: true,
        email: true,
        rol: true,
        clienteId: true,
        cliente: {
          select: {
            id: true,
            nombre: true,
            apellido: true,
            lat: true,
            long: true,
          },
        },
      },
    });
    return user;
  }
}
@ApiTags('Autenticación')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Public()
  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  register(
    @Body({ schema: credentialsSchema })
    body: z.infer<typeof credentialsSchema>,
  ) {
    return this.auth.register(body);
  }
  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  login(
    @Body({ schema: credentialsSchema })
    body: z.infer<typeof credentialsSchema>,
  ) {
    return this.auth.login(body);
  }
  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() actor: Actor) {
    return this.auth.me(actor);
  }
}
@Module({
  imports: [
    PrismaModule,
    AuthenticationModule.forRoot({
      accessToken: {
        key: envs.jwtSecret,
        ttl: envs.jwtTtlSeconds * 1000,
        issuer: 'fraude-api',
        audience: 'fraude-web',
      },
      refreshToken: false,
    }),
  ],
  providers: [JwtAuth, AuthService],
  controllers: [AuthController],
})
export class AuthModule {}

/** Import after AuthModule so authentication always precedes role checks. */
@Module({
  imports: [
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60000, limit: 120 }] }),
  ],
  providers: [
    RolesGuard,
    { provide: APP_GUARD, useExisting: RolesGuard },
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
  ],
})
export class PermissionsModule {}
