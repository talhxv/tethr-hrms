import type { MigrationInterface, QueryRunner } from 'typeorm';

// A posting can send applicants to an outside form (a Google Form, say) instead
// of the HRMS application form. Null keeps the HRMS form, so existing postings
// behave as before.
export class JobPostingApplyUrl1793760000000 implements MigrationInterface {
  name = 'JobPostingApplyUrl1793760000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "job_postings" ADD COLUMN "applyUrl" character varying(1000)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "job_postings" DROP COLUMN "applyUrl"`);
  }
}
