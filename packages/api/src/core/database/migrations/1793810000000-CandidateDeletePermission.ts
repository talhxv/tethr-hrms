import type { MigrationInterface, QueryRunner } from 'typeorm';

// "Delete candidate": a new permission for the Tethr admin and HR roles.
export class CandidateDeletePermission1793810000000 implements MigrationInterface {
  name = 'CandidateDeletePermission1793810000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Roles are tenant data seeded once, so the grant is added to the existing
    // admin and HR roles here, as SYSTEM_ROLES grants it to new ones.
    await queryRunner.query(`UPDATE "roles" SET "permissions" = "permissions" || '["candidate:delete"]'::jsonb
      WHERE "key" IN ('tethrAdmin', 'tethrHr') AND NOT "permissions" @> '["candidate:delete"]'::jsonb`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE "roles" SET "permissions" = "permissions" - 'candidate:delete'`);
  }
}
