import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';
import { Public } from '@nestjs/authentication';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  @Public()
  getHello(): string {
    return this.appService.getHello();
  }
  @Get('health')
  @Public()
  health() {
    return { status: 'ok' };
  }
}
