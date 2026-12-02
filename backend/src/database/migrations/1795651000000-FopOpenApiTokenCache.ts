import type { MigrationInterface, QueryRunner } from 'typeorm'

export class FopOpenApiTokenCache1795651000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE hz_fop_openapi_tokens (
      scope text PRIMARY KEY,
      encrypted_token text NOT NULL,
      expires_at timestamptz NOT NULL
    )`)
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE hz_fop_openapi_tokens')
  }
}
