import type { MigrationInterface, QueryRunner } from 'typeorm';

const HAS_ACCOUNT = '{"fieldKey":"hasBankAlHabibAccount","equals":"Yes"}';
const NO_ACCOUNT = '{"fieldKey":"hasBankAlHabibAccount","equals":"No"}';

// The onboarding form's bank questions as the template now has them: the Bank
// Al Habib question first, its account details for "Yes", and the account the
// first salary goes to for "No". Written out here rather than imported, so the
// migration stays what it was when it ran.
const BANK_FIELDS = [
  {
    fieldKey: 'hasBankAlHabibAccount',
    label: 'Do you have a Bank Al Habib account?',
    type: 'select',
    required: true,
    options: '["Yes","No"]',
    helpText: null,
    showWhen: null,
  },
  {
    fieldKey: 'bankAlHabibAccountNumber',
    label: 'Bank Al Habib account number',
    type: 'text',
    required: true,
    options: '[]',
    helpText: 'Your salary is paid into this account.',
    showWhen: HAS_ACCOUNT,
  },
  {
    fieldKey: 'bankBranchAddress',
    label: 'Bank Al Habib branch address',
    type: 'text',
    required: false,
    options: '[]',
    helpText: 'The branch where you hold your account.',
    showWhen: HAS_ACCOUNT,
  },
  {
    fieldKey: 'bankBranchCode',
    label: 'Bank Al Habib branch code',
    type: 'text',
    required: false,
    options: '[]',
    helpText: null,
    showWhen: HAS_ACCOUNT,
  },
  {
    fieldKey: 'bankName',
    label: 'Bank name',
    type: 'text',
    required: true,
    options: '[]',
    helpText: 'Your first salary is paid here until your Bank Al Habib account is open.',
    showWhen: NO_ACCOUNT,
  },
  {
    fieldKey: 'bankAccountNumber',
    label: 'Bank account number',
    type: 'text',
    required: true,
    options: '[]',
    helpText: null,
    showWhen: NO_ACCOUNT,
  },
] as const;

// The template's field order, so the question comes before what depends on it.
const TEMPLATE_ORDER: readonly string[] = [
  'firstName',
  'lastName',
  'dateOfBirth',
  'gender',
  'nationalId',
  'personalEmail',
  'phoneNumber',
  'addressLine1',
  'city',
  'country',
  'postalCode',
  'emergencyContactName',
  'emergencyContactRelation',
  'emergencyContactPhoneNumber',
  'hasBankAlHabibAccount',
  'bankAlHabibAccountNumber',
  'bankBranchAddress',
  'bankBranchCode',
  'bankName',
  'bankAccountNumber',
  'curriculumVitae',
  'idDocument',
  'expectedStartDate',
  'notes',
];

const INTAKE_FORMS = `SELECT "id", "organizationId" FROM "form_definitions" WHERE "slug" = 'employee-intake'`;

// Form fields that are asked only when an earlier answer matches, and the
// existing onboarding forms brought in line with the template's bank questions.
export class ConditionalFormFields1793820000000 implements MigrationInterface {
  name = 'ConditionalFormFields1793820000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "form_fields" ADD COLUMN IF NOT EXISTS "showWhen" jsonb`);

    for (const field of BANK_FIELDS) {
      // A form made before a question existed gets it now.
      await queryRunner.query(
        `INSERT INTO "form_fields"
           ("organizationId", "formId", "fieldKey", "label", "type", "required", "options", "sortOrder", "step")
         SELECT "form"."organizationId", "form"."id", $1::varchar, $2::varchar, $3::varchar, $4::boolean, $5::jsonb, $6::int, 3
         FROM (${INTAKE_FORMS}) AS "form"
         WHERE NOT EXISTS (
           SELECT 1 FROM "form_fields" AS "existing"
           WHERE "existing"."formId" = "form"."id" AND "existing"."fieldKey" = $1::varchar
         )`,
        [
          field.fieldKey,
          field.label,
          field.type,
          field.required,
          field.options,
          TEMPLATE_ORDER.indexOf(field.fieldKey),
        ],
      );
      await queryRunner.query(
        `UPDATE "form_fields" AS "field"
         SET "label" = $2, "required" = $3, "helpText" = $4, "showWhen" = $5::jsonb
         FROM (${INTAKE_FORMS}) AS "form"
         WHERE "field"."formId" = "form"."id"
           AND "field"."organizationId" = "form"."organizationId"
           AND "field"."fieldKey" = $1`,
        [field.fieldKey, field.label, field.required, field.helpText, field.showWhen],
      );
    }

    for (const [index, fieldKey] of TEMPLATE_ORDER.entries()) {
      await queryRunner.query(
        `UPDATE "form_fields" AS "field"
         SET "sortOrder" = $2
         FROM (${INTAKE_FORMS}) AS "form"
         WHERE "field"."formId" = "form"."id"
           AND "field"."organizationId" = "form"."organizationId"
           AND "field"."fieldKey" = $1`,
        [fieldKey, index],
      );
    }
  }

  // Labels, help text and order stay as up left them: they are harmless
  // without the conditions. The new question goes, with the conditions.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "form_fields" AS "field"
       USING (${INTAKE_FORMS}) AS "form"
       WHERE "field"."formId" = "form"."id" AND "field"."fieldKey" = 'bankAlHabibAccountNumber'`,
    );
    await queryRunner.query(`ALTER TABLE "form_fields" DROP COLUMN IF EXISTS "showWhen"`);
  }
}
