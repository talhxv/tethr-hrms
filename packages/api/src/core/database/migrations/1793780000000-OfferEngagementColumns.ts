import type { MigrationInterface, QueryRunner } from 'typeorm';

// Repair migration: the original pre-hire migrations were recorded as applied
// before their four Offer ALTER statements were added. IF NOT EXISTS makes this
// safe for databases where the columns were already repaired manually.
export class OfferEngagementColumns1793780000000 implements MigrationInterface {
  name = 'OfferEngagementColumns1793780000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "employmentBasis" character varying(16) NOT NULL DEFAULT 'fullTime'`,
    );
    await queryRunner.query(
      `ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "partTimeStartDate" date`,
    );
    await queryRunner.query(`ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "partTimeEndDate" date`);
    await queryRunner.query(
      `ALTER TABLE "offers" ADD COLUMN IF NOT EXISTS "equivalentMonthlySalary" numeric(14,2)`,
    );
  }

  public async down(): Promise<void> {
    // Intentionally retained: the columns repair a previously-applied migration
    // and may already contain live offer terms.
  }
}
