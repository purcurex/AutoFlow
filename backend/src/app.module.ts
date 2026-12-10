import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from './modules/auth/auth.module'
import { UsersModule } from './modules/users/users.module'
import { AiModule } from './modules/ai/ai.module'
import { ShopifySearchModule } from './modules/shopify-search/shopify-search.module'
import { FacebookAdsModule } from './modules/facebook-ads/facebook-ads.module'
import { SeederModule } from './modules/seeder/seeder.module'
import { AutoflowModule } from './modules/autoflow/autoflow.module'
import { APP_GUARD } from '@nestjs/core'
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler'
import { IsolatedThrottlerStorage } from './common/isolated-throttler-storage'
import { environmentFiles } from './config/env-files'
import { databaseLoggingOptions } from './database/slow-query-logger'
import { validateEnvironment } from './config/environment'
import { HealthModule } from './modules/health/health.module'
import { FopIntegrationModule } from './modules/fop-integration/fop-integration.module'
import { QuotationModule } from './modules/quotation/quotation.module'
import { ObservabilityModule } from './modules/observability/observability.module'
import { OpportunitiesModule } from './modules/opportunities/opportunities.module'
import { OrganizationModule } from './modules/organization/organization.module'

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: environmentFiles(),
      validate: validateEnvironment,
    }),

    ThrottlerModule.forRoot({ storage: new IsolatedThrottlerStorage(), throttlers: [
      {
        name: 'default',
        ttl: 60 * 1000,
        limit: 120,
      },
    ] }),

    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get('DB_HOST', 'localhost'),
        port: configService.get('DB_PORT', 5432),
        username: configService.get('DB_USERNAME', 'postgres'),
        password: configService.get('DB_PASSWORD', 'postgres'),
        database: configService.get('DB_DATABASE', 'autoflow'),
        ssl: configService.get('DB_SSL', 'false') === 'true'
          ? {
              rejectUnauthorized:
                configService.get('DB_SSL_REJECT_UNAUTHORIZED', 'true') !== 'false',
            }
          : false,
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        migrations: [__dirname + '/database/migrations/[0-9]*{.ts,.js}'],
        migrationsTableName: 'typeorm_migrations',
        synchronize: configService.get('DB_SYNCHRONIZE', 'false') === 'true',
        migrationsRun: configService.get('DB_MIGRATIONS_RUN', 'false') === 'true',
        ...databaseLoggingOptions(configService.get('NODE_ENV'), configService.get('DB_SLOW_QUERY_MS')),
      }),
      inject: [ConfigService],
    }),

    AuthModule,
    UsersModule,
    AiModule,
    ShopifySearchModule,
    FacebookAdsModule,
    AutoflowModule,
    SeederModule,
    HealthModule,
    FopIntegrationModule,
    QuotationModule,
    ObservabilityModule,
    OrganizationModule,
    OpportunitiesModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
