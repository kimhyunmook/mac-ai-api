import { Module } from '@nestjs/common';
import { EngineModule } from '../engine/engine.module';
import { GatewayController } from './gateway.controller';
@Module({ imports: [EngineModule], controllers: [GatewayController] })
export class GatewayModule {}
