import {
  CallHandler,
  Catch,
  ExceptionFilter,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { ArgumentsHost, ExecutionContext } from '@nestjs/common';
import type { Response } from 'express';
import { map } from 'rxjs';
import { present } from './presentation';

@Injectable()
export class PresentationInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(map(present));
  }
}
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : (error as { code?: string })?.code === 'P2002'
          ? 409
          : (error as { code?: string })?.code === 'P2025'
            ? 404
            : 500;
    const body =
      error instanceof HttpException ? error.getResponse() : undefined;
    response.status(status).json({
      statusCode: status,
      message:
        typeof body === 'string'
          ? body
          : ((body as { message?: unknown })?.message ??
            (status === 409
              ? 'Conflicto: recurso duplicado'
              : status === 404
                ? 'Recurso no encontrado'
                : 'Error interno')),
    });
  }
}
