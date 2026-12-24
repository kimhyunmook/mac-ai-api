import { AuthModule } from './resources/auth/auth.module';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { InternalModule } from './resources/internal/internal.module';
import { SessionsModule } from './resources/sessions/sessions.module';
import { DatabaseExplorerModule } from './resources/database-explorer/database-explorer.module';
import { SkillsModule } from './resources/skills/skills.module';
import { McpModule } from './resources/mcp/mcp.module';
import { TrainingModule } from './resources/training/training.module';
import { KnowledgeModule } from './resources/knowledge/knowledge.module';
import { GatewayModule } from './resources/gateway/gateway.module';

@Module({
  imports: [
    ConfigModule.forRoot({ ignoreEnvFile: true }),
    AuthModule,
    InternalModule,
    SessionsModule,
    DatabaseExplorerModule,
    SkillsModule,
    McpModule,
    TrainingModule,
    KnowledgeModule,
    // The streaming fallback must follow every local route.
    GatewayModule,
  ],
})
export class AppModule {}
