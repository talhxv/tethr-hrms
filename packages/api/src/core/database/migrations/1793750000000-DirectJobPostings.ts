import type { MigrationInterface, QueryRunner } from 'typeorm';

// Job postings can now be posted directly by Tethr HR (no hiring request) and
// listed on the tethrhq.com careers page. Adds the careers-page fields and the
// website flag, and makes the source request optional. Existing postings keep
// every value; they are not listed on the website until someone turns it on.
export class DirectJobPostings1793750000000 implements MigrationInterface {
  name = 'DirectJobPostings1793750000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "job_postings" ALTER COLUMN "sourceHiringRequestId" DROP NOT NULL`,
    );
    await queryRunner.query(`ALTER TABLE "job_postings"
      ADD COLUMN "tagline" character varying(160),
      ADD COLUMN "responsibilities" jsonb NOT NULL DEFAULT '[]',
      ADD COLUMN "requirements" jsonb NOT NULL DEFAULT '[]',
      ADD COLUMN "note" character varying(500),
      ADD COLUMN "employmentType" character varying(20),
      ADD COLUMN "location" character varying(120),
      ADD COLUMN "department" character varying(120),
      ADD COLUMN "salaryPeriod" character varying(10),
      ADD COLUMN "listedOnWebsite" boolean NOT NULL DEFAULT false`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "job_postings"
      DROP COLUMN "listedOnWebsite",
      DROP COLUMN "salaryPeriod",
      DROP COLUMN "department",
      DROP COLUMN "location",
      DROP COLUMN "employmentType",
      DROP COLUMN "note",
      DROP COLUMN "requirements",
      DROP COLUMN "responsibilities",
      DROP COLUMN "tagline"`);
    // Direct postings have no request; they cannot survive the NOT NULL.
    await queryRunner.query(`DELETE FROM "job_postings" WHERE "sourceHiringRequestId" IS NULL`);
    await queryRunner.query(
      `ALTER TABLE "job_postings" ALTER COLUMN "sourceHiringRequestId" SET NOT NULL`,
    );
  }
}
