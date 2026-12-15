import {
  shownFormFields,
  toId,
  type FormFieldCondition,
  type FormFieldType,
  type FormId,
  type FormSubmissionId,
  type FormTarget,
  type OrganizationId,
} from '@hrms/shared';
import { randomBytes } from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, type FindOptionsWhere, MoreThan } from 'typeorm';

import { NotFoundError, UnauthenticatedError, ValidationFailedError } from '../../common/errors';
import { ConfigService } from '../../core/config/config.service';
import { StorageService } from '../../core/documents/storage.service';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';

import { FormDefinition, type FormDefinitionStatus } from './entities/form-definition.entity';
import { FormField } from './entities/form-field.entity';
import { FormLink } from './entities/form-link.entity';
import { FormSubmission, type FormSubmissionFile } from './entities/form-submission.entity';
import { FormUploadTicket } from './entities/form-upload-ticket.entity';
import { FormRateLimiter } from './form-rate-limiter';
import {
  FORM_DEFINITION_REPOSITORY,
  FORM_FIELD_REPOSITORY,
  FORM_LINK_REPOSITORY,
  FORM_SUBMISSION_REPOSITORY,
  FORM_UPLOAD_TICKET_REPOSITORY,
} from './forms.tokens';

export type CreateFormFieldData = {
  readonly fieldKey: string;
  readonly label: string;
  readonly type: FormFieldType;
  readonly required?: boolean;
  readonly options?: readonly string[];
  readonly mapsTo?: string | null;
  readonly helpText?: string | null;
  readonly step?: number | null;
  readonly showWhen?: FormFieldCondition | null;
};

export type CreateFormData = {
  readonly name: string;
  readonly slug: string;
  readonly target?: FormTarget;
  readonly status?: FormDefinitionStatus;
  readonly fields: readonly CreateFormFieldData[];
};

export type SubmitFormData = {
  readonly answers: Readonly<Record<string, string>>;
  readonly files: readonly FormSubmissionFile[];
  readonly metadata: Readonly<Record<string, unknown>>;
};

export type PublicForm = {
  readonly form: FormDefinition;
  readonly fields: readonly FormField[];
};

export type PreparedFormUpload = {
  readonly storageKey: string;
  readonly url: string;
  readonly method: 'PUT';
  readonly headers: readonly { readonly name: string; readonly value: string }[];
  readonly expiresAt: Date;
};

// What the projection consumer needs to turn a submission into its downstream
// record: the raw submission plus the field definitions (for `mapsTo`).
export type SubmissionProjection = {
  readonly submission: FormSubmission;
  readonly fields: readonly FormField[];
};

const FIELD_KEY_PATTERN = /^[a-z][a-zA-Z0-9_]{0,63}$/;
// Same shape the intake projection enforces; catching it here turns a silent
// orphaned submission into a field error the applicant can fix. The lookahead
// keeps the match linear on malformed dotted domains while accepting the same
// values as the former pattern.
const EMAIL_PATTERN = /^[^\s@]+@(?=[^\s@][^\s@]*\.[^\s@])[^\s@]+$/;
const MAX_EMAIL_LENGTH = 320;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 3;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
// Neutral options: the answer is a self-description, not a statutory fact, and
// every option is one a hire can pick without outing themselves.
const GENDER_OPTIONS: readonly string[] = [
  'Female',
  'Male',
  'Other',
  'Prefer not to say',
];

const APPLICATION_FORM_FIELDS: readonly CreateFormFieldData[] = [
  { fieldKey: 'fullName', label: 'Full name', type: 'text', required: true, mapsTo: 'candidate.fullName' },
  { fieldKey: 'email', label: 'Email', type: 'email', required: true, mapsTo: 'candidate.email' },
  { fieldKey: 'phone', label: 'Phone', type: 'phone', mapsTo: 'candidate.phone' },
  { fieldKey: 'linkedin', label: 'LinkedIn', type: 'text', mapsTo: 'candidate.linkedin' },
  { fieldKey: 'portfolio', label: 'Portfolio', type: 'text', mapsTo: 'candidate.portfolio' },
  { fieldKey: 'resume', label: 'Resume (CV)', type: 'file', required: true, mapsTo: 'document.resume' },
  { fieldKey: 'currentTitle', label: 'Current title', type: 'text', mapsTo: 'application.currentTitle' },
  { fieldKey: 'currentSalary', label: 'Current salary', type: 'number', mapsTo: 'application.currentSalary' },
  { fieldKey: 'expectedSalary', label: 'Expected salary', type: 'number', mapsTo: 'application.expectedSalary' },
  { fieldKey: 'salaryCurrency', label: 'Salary currency', type: 'text', mapsTo: 'application.salaryCurrency' },
  { fieldKey: 'yearsOfExperience', label: 'Years of experience', type: 'number', mapsTo: 'application.yearsExperience' },
  { fieldKey: 'location', label: 'Location', type: 'text', mapsTo: 'application.location' },
  { fieldKey: 'skills', label: 'Tech, stack and skills', type: 'textarea', mapsTo: 'application.skills' },
  { fieldKey: 'coverNote', label: "Tell us why you're a good fit", type: 'textarea', mapsTo: 'application.coverNote' },
];

// Tethr pays salaries into Bank Al Habib. Someone with an account there is paid
// into it, so only its details are asked; someone without one gives the bank
// account their first salary goes to while their Bank Al Habib account opens.
const HAS_BANK_AL_HABIB_ACCOUNT: FormFieldCondition = {
  fieldKey: 'hasBankAlHabibAccount',
  equals: 'Yes',
};
const NO_BANK_AL_HABIB_ACCOUNT: FormFieldCondition = {
  fieldKey: 'hasBankAlHabibAccount',
  equals: 'No',
};

// The employee onboarding intake form's template (four steps, mirroring the
// Google Form it replaces). `mapsTo` uses the `employee.` convention exactly
// where EmployeeService.create takes the fact (firstName, lastName,
// dateOfBirth, workEmail, hireDate); everything the Employee spine does not
// carry (residence, emergency contact, bank, national ID, notes) stays in the
// submission's answers only.
const EMPLOYEE_INTAKE_FORM_FIELDS: readonly CreateFormFieldData[] = [
  // Step 1 — personal details.
  { fieldKey: 'firstName', label: 'First name', type: 'text', required: true, mapsTo: 'employee.firstName', step: 1 },
  { fieldKey: 'lastName', label: 'Last name', type: 'text', required: true, mapsTo: 'employee.lastName', step: 1 },
  { fieldKey: 'dateOfBirth', label: 'Date of birth', type: 'date', required: true, mapsTo: 'employee.dateOfBirth', step: 1 },
  { fieldKey: 'gender', label: 'Gender', type: 'select', options: GENDER_OPTIONS, step: 1 },
  { fieldKey: 'nationalId', label: 'National ID (CNIC)', type: 'text', required: true, step: 1 },
  { fieldKey: 'personalEmail', label: 'Personal email', type: 'email', required: true, mapsTo: 'employee.workEmail', step: 1 },
  { fieldKey: 'phoneNumber', label: 'Phone number', type: 'phone', required: true, step: 1 },
  // Step 2 — residence.
  { fieldKey: 'addressLine1', label: 'Address line 1', type: 'text', required: true, step: 2 },
  { fieldKey: 'city', label: 'City', type: 'text', required: true, step: 2 },
  { fieldKey: 'country', label: 'Country', type: 'text', required: true, step: 2 },
  { fieldKey: 'postalCode', label: 'Postal code', type: 'text', step: 2 },
  // Step 3 — emergency contact and bank details (answers only: no Employee
  // column carries them).
  { fieldKey: 'emergencyContactName', label: 'Emergency contact name', type: 'text', required: true, step: 3 },
  { fieldKey: 'emergencyContactRelation', label: 'Emergency contact relation', type: 'text', required: true, step: 3 },
  { fieldKey: 'emergencyContactPhoneNumber', label: 'Emergency contact phone number', type: 'phone', required: true, step: 3 },
  {
    fieldKey: 'hasBankAlHabibAccount',
    label: 'Do you have a Bank Al Habib account?',
    type: 'select',
    options: ['Yes', 'No'],
    required: true,
    step: 3,
  },
  // With a Bank Al Habib account: where the salary is paid.
  {
    fieldKey: 'bankAlHabibAccountNumber',
    label: 'Bank Al Habib account number',
    type: 'text',
    required: true,
    helpText: 'Your salary is paid into this account.',
    step: 3,
    showWhen: HAS_BANK_AL_HABIB_ACCOUNT,
  },
  {
    fieldKey: 'bankBranchAddress',
    label: 'Bank Al Habib branch address',
    type: 'text',
    helpText: 'The branch where you hold your account.',
    step: 3,
    showWhen: HAS_BANK_AL_HABIB_ACCOUNT,
  },
  {
    fieldKey: 'bankBranchCode',
    label: 'Bank Al Habib branch code',
    type: 'text',
    step: 3,
    showWhen: HAS_BANK_AL_HABIB_ACCOUNT,
  },
  // Without one: the account their first salary goes to until it is open.
  {
    fieldKey: 'bankName',
    label: 'Bank name',
    type: 'text',
    required: true,
    helpText: 'Your first salary is paid here until your Bank Al Habib account is open.',
    step: 3,
    showWhen: NO_BANK_AL_HABIB_ACCOUNT,
  },
  {
    fieldKey: 'bankAccountNumber',
    label: 'Bank account number',
    type: 'text',
    required: true,
    step: 3,
    showWhen: NO_BANK_AL_HABIB_ACCOUNT,
  },
  // Step 4 — documents and start.
  { fieldKey: 'curriculumVitae', label: 'Curriculum vitae (CV)', type: 'file', step: 4 },
  { fieldKey: 'idDocument', label: 'ID document', type: 'file', step: 4 },
  { fieldKey: 'expectedStartDate', label: 'Expected start date', type: 'date', mapsTo: 'employee.hireDate', step: 4 },
  { fieldKey: 'notes', label: 'Notes', type: 'textarea', step: 4 },
];

// Drops answers and files for questions the respondent was not asked (a
// conditional field whose condition their answers do not meet), so a stale
// answer from before they changed their mind is never stored. Answers to keys
// the form does not have are kept, for validation to reject.
const withoutHiddenAnswers = (
  fields: readonly FormField[],
  data: SubmitFormData,
): SubmitFormData => {
  const known = new Set(fields.map((field) => field.fieldKey));
  const shown = new Set(shownFormFields(fields, data.answers).map((field) => field.fieldKey));
  const asked = (fieldKey: string): boolean => !known.has(fieldKey) || shown.has(fieldKey);
  return {
    ...data,
    answers: Object.fromEntries(
      Object.entries(data.answers).filter(([fieldKey]) => asked(fieldKey)),
    ),
    files: data.files.filter((file) => asked(file.fieldKey)),
  };
};

// The generic form engine. Definitions, fields and submissions are ordinary
// tenant-scoped records; the public surface is the resolver's job (it verifies
// the signed link, then runs everything inside the link's tenant).
@Injectable()
export class FormsService {
  constructor(
    @Inject(FORM_DEFINITION_REPOSITORY)
    private readonly forms: TenantScopedRepository<FormDefinition>,
    @Inject(FORM_FIELD_REPOSITORY)
    private readonly fields: TenantScopedRepository<FormField>,
    @Inject(FORM_SUBMISSION_REPOSITORY)
    private readonly submissions: TenantScopedRepository<FormSubmission>,
    @Inject(FORM_UPLOAD_TICKET_REPOSITORY)
    private readonly tickets: TenantScopedRepository<FormUploadTicket>,
    @Inject(FORM_LINK_REPOSITORY)
    private readonly links: TenantScopedRepository<FormLink>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
    private readonly storage: StorageService,
    private readonly publisher: DomainEventPublisher,
    private readonly rateLimiter: FormRateLimiter,
    private readonly config: ConfigService,
  ) {}

  async createForm(input: CreateFormData): Promise<PublicForm> {
    const name = input.name.trim();
    if (!name) {
      throw new ValidationFailedError('A form needs a name');
    }
    for (const [index, field] of input.fields.entries()) {
      this.assertFieldDefinition(field);
      const condition = field.showWhen;
      if (
        condition &&
        !input.fields.slice(0, index).some((earlier) => earlier.fieldKey === condition.fieldKey)
      ) {
        throw new ValidationFailedError('A field can only depend on an earlier field', {
          fieldKey: field.fieldKey,
        });
      }
    }
    const form = await this.forms.save(
      this.forms.create({
        name,
        slug: input.slug.trim().toLowerCase(),
        status: input.status ?? 'draft',
        target: input.target ?? 'generic',
      }),
    );
    const formId = toId<FormId>(form.id);
    const savedFields: FormField[] = [];
    for (const [index, field] of input.fields.entries()) {
      savedFields.push(
        await this.fields.save(
          this.fields.create({
            formId,
            fieldKey: field.fieldKey,
            label: field.label,
            type: field.type,
            required: field.required ?? false,
            options: [...(field.options ?? [])],
            sortOrder: index,
            mapsTo: field.mapsTo ?? null,
            helpText: field.helpText ?? null,
            step: field.step ?? null,
            showWhen: field.showWhen ?? null,
          }),
        ),
      );
    }
    return { form, fields: savedFields };
  }

  async listForms(): Promise<PublicForm[]> {
    const forms = await this.forms.find({ order: { createdAt: 'DESC' } });
    const records: PublicForm[] = [];
    for (const form of forms) {
      records.push({ form, fields: await this.getFields(toId<FormId>(form.id)) });
    }
    return records;
  }

  // Only published forms render; the link token carries the org and form id, so
  // this reads under the link's tenant and refuses drafts.
  async getPublicForm(formId: FormId): Promise<PublicForm> {
    const form = await this.forms.findById(formId);
    if (!form || form.status !== 'published') {
      throw new NotFoundError('Form not found', { id: formId });
    }
    const fields = await this.getFields(formId);
    if (form.target === 'employeeIntake') {
      await this.backfillFieldSteps(fields);
    }
    return { form, fields };
  }

  async mintLink(formId: FormId, refId?: string | null): Promise<{ slug: string; expiresAt: Date }> {
    const ttlDays = this.config.get('FORM_LINK_TTL_DAYS');
    const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
    const slug = randomBytes(6).toString('base64url');
    const link = this.links.create({
      slug,
      formDefinitionId: formId,
      refId: refId ?? null,
      expiresAt,
    });
    await this.links.save(link);
    return { slug, expiresAt };
  }

  async resolveLink(slug: string): Promise<{ formId: FormId; organizationId: OrganizationId; refId: string | null }> {
    const link = await this.dataSource.getRepository(FormLink).findOne({
      where: { slug, expiresAt: MoreThan(new Date()) },
    });
    if (!link) {
      throw new UnauthenticatedError('This form link is invalid or has expired');
    }
    return {
      formId: toId<FormId>(link.formDefinitionId),
      organizationId: toId<OrganizationId>(link.organizationId),
      refId: link.refId,
    };
  }

  async prepareFileUpload(input: {
    readonly formId: FormId;
    readonly fieldKey: string;
    readonly fileName: string;
    readonly contentType: string;
    readonly sizeBytes: number;
    readonly rateLimitKey: string;
  }): Promise<PreparedFormUpload> {
    this.rateLimiter.consume(
      input.rateLimitKey,
      this.config.get('FORM_UPLOAD_LIMIT_PER_10_MIN'),
      RATE_LIMIT_WINDOW_MS,
    );
    const fields = await this.getFields(input.formId);
    const field = fields.find((candidate) => candidate.fieldKey === input.fieldKey);
    if (!field || field.type !== 'file') {
      throw new ValidationFailedError('Unknown file field');
    }
    if (input.sizeBytes <= 0 || input.sizeBytes > MAX_FILE_BYTES) {
      throw new ValidationFailedError('File must be between 1 byte and 10 MB');
    }
    const safeName = input.fileName.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-120) || 'upload';
    const storageKey = `form-submissions/${input.formId}/${Date.now().toString(36)}-${safeName}`;
    const upload = await this.storage.createSignedUpload({
      storageKey,
      contentType: input.contentType,
    });
    // Record exactly what was issued; submission can only reference a ticket.
    await this.tickets.save(
      this.tickets.create({
        formId: input.formId,
        fieldKey: input.fieldKey,
        storageKey,
        contentType: input.contentType,
        sizeBytes: String(input.sizeBytes),
        expiresAt: upload.expiresAt,
        usedAt: null,
      }),
    );
    return upload;
  }

  async submitForm(input: {
    readonly formId: FormId;
    readonly data: SubmitFormData;
    readonly rateLimitKey: string;
  }): Promise<FormSubmission> {
    this.rateLimiter.consume(
      input.rateLimitKey,
      this.config.get('FORM_SUBMIT_LIMIT_PER_10_MIN'),
      RATE_LIMIT_WINDOW_MS,
    );
    const publicForm = await this.getPublicForm(input.formId);
    const data = withoutHiddenAnswers(publicForm.fields, input.data);
    this.validateSubmission(publicForm.fields, data);
    const tickets = await this.verifyUploadTickets(publicForm.fields, data);

    // Claim every ticket and insert the submission in one transaction: a ticket
    // can back exactly one submission even under concurrent requests. The
    // form.submitted event joins the same transaction (transactional outbox) —
    // a crash between the insert and the publish can no longer drop the ATS
    // intake, and a rolled-back submission never emits.
    const organizationId = this.tenantContext.getOrganizationId();
    return this.dataSource.transaction(async (manager) => {
      for (const ticket of tickets) {
        const claim = await manager
          .createQueryBuilder()
          .update(FormUploadTicket)
          .set({ usedAt: new Date() })
          .where('id = :id', { id: ticket.id })
          .andWhere('"usedAt" IS NULL')
          .execute();
        if (!claim.affected) {
          throw new ValidationFailedError('That uploaded file was already submitted');
        }
      }
      const submission = await manager.save(
        manager.create(FormSubmission, {
          organizationId,
          formId: input.formId,
          answers: { ...data.answers },
          files: [...data.files],
          submittedAt: new Date(),
          status: 'pending',
          statusReason: null,
          metadata: { ...input.data.metadata },
          targetRefType: null,
          targetRefId: null,
        }),
      );
      await this.publisher.publishWithin(manager, {
        name: 'form.submitted',
        payload: {
          formId: input.formId,
          submissionId: toId<FormSubmissionId>(submission.id),
          target: publicForm.form.target,
        },
      });
      return submission;
    });
  }

  // The application form's template. Idempotent by slug; the first consumer of
  // the engine and the reason the exact intake columns are configuration.
  async ensureApplicationForm(): Promise<PublicForm> {
    const existing = await this.forms.findOne({ where: { slug: 'application' } });
    if (existing) {
      return { form: existing, fields: await this.getFields(toId<FormId>(existing.id)) };
    }
    return this.createForm({
      name: 'Application form',
      slug: 'application',
      target: 'application',
      status: 'published',
      fields: APPLICATION_FORM_FIELDS,
    });
  }

  // The employee intake form's template, idempotent by slug exactly like the
  // application form's. Its `form.submitted` events (target 'employeeIntake')
  // are consumed by the employee module's intake projection.
  async ensureEmployeeIntakeForm(): Promise<PublicForm> {
    const existing = await this.forms.findOne({ where: { slug: 'employee-intake' } });
    if (existing) {
      const formId = toId<FormId>(existing.id);
      await this.backfillMissingIntakeFields(formId, await this.getFields(formId));
      const fields = await this.getFields(formId);
      await this.backfillFieldSteps(fields);
      return { form: existing, fields };
    }
    return this.createForm({
      name: 'Employee onboarding intake',
      slug: 'employee-intake',
      target: 'employeeIntake',
      status: 'published',
      fields: EMPLOYEE_INTAKE_FORM_FIELDS,
    });
  }

  // Fields added to the intake template after a workspace's form was created
  // (e.g. the bank-branch questions) are appended to that form, in template
  // order, so every workspace asks the same questions.
  private async backfillMissingIntakeFields(formId: FormId, fields: FormField[]): Promise<void> {
    const present = new Set(fields.map((field) => field.fieldKey));
    for (const [index, template] of EMPLOYEE_INTAKE_FORM_FIELDS.entries()) {
      if (present.has(template.fieldKey)) continue;
      await this.fields.save(
        this.fields.create({
          formId,
          fieldKey: template.fieldKey,
          label: template.label,
          type: template.type,
          required: template.required ?? false,
          options: [...(template.options ?? [])],
          sortOrder: index,
          mapsTo: template.mapsTo ?? null,
          helpText: template.helpText ?? null,
          step: template.step ?? null,
          showWhen: template.showWhen ?? null,
        }),
      );
    }
  }

  private async backfillFieldSteps(fields: FormField[]): Promise<void> {
    const templateByKey = new Map(
      EMPLOYEE_INTAKE_FORM_FIELDS.map((t) => [t.fieldKey, t]),
    );
    const toUpdate = fields.filter(
      (f) => f.step === null && templateByKey.get(f.fieldKey)?.step != null,
    );
    if (toUpdate.length === 0) return;
    for (const field of toUpdate) {
      const template = templateByKey.get(field.fieldKey)!;
      field.step = template.step ?? null;
      await this.fields.save(field);
    }
  }

  // A form manager's view of what a form collected. Generic on purpose: any
  // definition's submissions, newest first — the target-specific meaning of an
  // answer stays with the module that projected it.
  listSubmissions(formId: FormId): Promise<FormSubmission[]> {
    return this.submissions.find({ where: { formId }, order: { submittedAt: 'DESC' } });
  }

  async getSubmissionById(submissionId: FormSubmissionId): Promise<FormSubmission> {
    const submission = await this.submissions.findById(submissionId);
    if (!submission) {
      throw new NotFoundError('Form submission not found', { id: submissionId });
    }
    return submission;
  }

  // Published interface: remove the submissions of someone who is gone (a
  // deleted candidate's application or onboarding form), with the upload
  // tickets of the files they carried. Joins the caller's transaction and
  // returns the files' storage keys; the caller removes those with
  // `deleteStoredFiles` once its transaction has committed.
  async deleteSubmissions(
    submissionIds: readonly string[],
    manager: EntityManager,
  ): Promise<readonly string[]> {
    if (submissionIds.length === 0) return [];
    const organizationId = this.tenantContext.getOrganizationId();
    const submissions = await manager.find(FormSubmission, {
      where: submissionIds.map((id) => ({ id, organizationId })),
    });
    const storageKeys = submissions.flatMap((submission) =>
      (submission.files ?? []).map((file) => file.storageKey),
    );
    for (const storageKey of storageKeys) {
      await manager.delete(FormUploadTicket, { storageKey, organizationId });
    }
    for (const submission of submissions) {
      await manager.delete(FormSubmission, { id: submission.id, organizationId });
    }
    return storageKeys;
  }

  // Best-effort: a file left behind is not worth failing a committed delete.
  async deleteStoredFiles(storageKeys: readonly string[]): Promise<void> {
    for (const storageKey of new Set(storageKeys)) {
      await this.storage.deleteObject(storageKey).catch(() => undefined);
    }
  }

  private async getFields(formId: FormId): Promise<FormField[]> {
    return this.fields.find({ where: { formId }, order: { sortOrder: 'ASC' } });
  }

  // Published interface for the projection consumers: the raw submission plus
  // its field definitions, and the back-link once the downstream record exists.
  async getSubmissionForProjection(submissionId: FormSubmissionId): Promise<SubmissionProjection> {
    const submission = await this.submissions.findById(submissionId);
    if (!submission) {
      throw new NotFoundError('Form submission not found', { id: submissionId });
    }
    return { submission, fields: await this.getFields(toId<FormId>(submission.formId)) };
  }

  async markSubmissionProjected(
    submissionId: FormSubmissionId,
    refType: string,
    refId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const submission = manager
      ? await manager.findOne(FormSubmission, {
          where: {
            id: submissionId,
            organizationId: this.tenantContext.getOrganizationId(),
          } as FindOptionsWhere<FormSubmission>,
        })
      : await this.submissions.findById(submissionId);
    if (!submission) return;
    submission.status = 'projected';
    submission.statusReason = null;
    submission.targetRefType = refType;
    submission.targetRefId = refId;
    await (manager ? manager.save(submission) : this.submissions.save(submission));
  }

  // The target refused the submission (e.g. the posting closed before it
  // arrived). Kept with a reason rather than dropped.
  async markSubmissionRejected(
    submissionId: FormSubmissionId,
    reason: string,
    manager?: EntityManager,
  ): Promise<void> {
    const submission = manager
      ? await manager.findOne(FormSubmission, {
          where: {
            id: submissionId,
            organizationId: this.tenantContext.getOrganizationId(),
          } as FindOptionsWhere<FormSubmission>,
        })
      : await this.submissions.findById(submissionId);
    if (!submission) return;
    submission.status = 'rejected';
    submission.statusReason = reason;
    await (manager ? manager.save(submission) : this.submissions.save(submission));
  }

  private assertFieldDefinition(field: CreateFormFieldData): void {
    if (!FIELD_KEY_PATTERN.test(field.fieldKey)) {
      throw new ValidationFailedError('Field keys must be camelCase identifiers', {
        fieldKey: field.fieldKey,
      });
    }
    if (field.type === 'select' && (field.options ?? []).length === 0) {
      throw new ValidationFailedError('Select fields need at least one option', {
        fieldKey: field.fieldKey,
      });
    }
  }

  private validateSubmission(fields: readonly FormField[], data: SubmitFormData): void {
    if (data.files.length > MAX_FILES) {
      throw new ValidationFailedError('Too many files');
    }
    const byKey = new Map(fields.map((field) => [field.fieldKey, field]));
    for (const answerKey of Object.keys(data.answers)) {
      if (!byKey.has(answerKey)) {
        throw new ValidationFailedError('Unknown form field', { fieldKey: answerKey });
      }
    }
    for (const file of data.files) {
      const field = byKey.get(file.fieldKey);
      if (!field || field.type !== 'file') {
        throw new ValidationFailedError('Unknown file field', { fieldKey: file.fieldKey });
      }
      if (file.sizeBytes <= 0 || file.sizeBytes > MAX_FILE_BYTES) {
        throw new ValidationFailedError('File must be between 1 byte and 10 MB');
      }
    }
    // A question the respondent was not asked cannot be required of them.
    for (const field of shownFormFields(fields, data.answers)) {
      if (!field.required) continue;
      if (field.type === 'file') {
        if (!data.files.some((file) => file.fieldKey === field.fieldKey)) {
          throw new ValidationFailedError(`${field.label} is required`, {
            fieldKey: field.fieldKey,
          });
        }
        continue;
      }
      const value = data.answers[field.fieldKey];
      if (value === undefined || value.trim() === '') {
        throw new ValidationFailedError(`${field.label} is required`, {
          fieldKey: field.fieldKey,
        });
      }
    }
    // An `email` field must carry a real address: the projection refuses to
    // build a candidate from a malformed one, and an anonymous applicant has no
    // other way to learn why nothing happened.
    for (const field of fields) {
      if (field.type !== 'email') continue;
      const value = data.answers[field.fieldKey]?.trim();
      if (value === undefined || value === '') continue;
      if (value.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(value)) {
        throw new ValidationFailedError(`${field.label} must be a valid email address`, {
          fieldKey: field.fieldKey,
        });
      }
    }
  }

  // Every file answer must match a ticket this form issued, be unused and
  // unexpired, and correspond to bytes that actually exist in object storage at
  // the declared size. Prefix-matching alone let anyone fabricate a key.
  private async verifyUploadTickets(
    fields: readonly FormField[],
    data: SubmitFormData,
  ): Promise<FormUploadTicket[]> {
    const tickets: FormUploadTicket[] = [];
    for (const file of data.files) {
      const field = fields.find((candidate) => candidate.fieldKey === file.fieldKey);
      if (!field) continue;
      const ticket = await this.tickets.findOne({
        where: { storageKey: file.storageKey, formId: field.formId, fieldKey: field.fieldKey },
      });
      if (!ticket) {
        throw new ValidationFailedError('That file was not uploaded through this form', {
          fieldKey: file.fieldKey,
        });
      }
      if (ticket.usedAt !== null) {
        throw new ValidationFailedError('That uploaded file was already submitted', {
          fieldKey: file.fieldKey,
        });
      }
      if (ticket.expiresAt.getTime() < Date.now()) {
        throw new ValidationFailedError('The upload link has expired — please upload again', {
          fieldKey: file.fieldKey,
        });
      }
      if (Number(ticket.sizeBytes) !== file.sizeBytes) {
        throw new ValidationFailedError('File size does not match the upload', {
          fieldKey: file.fieldKey,
        });
      }
      const stored = await this.storage.statObject(file.storageKey);
      if (!stored) {
        throw new ValidationFailedError('The uploaded file was not found in storage', {
          fieldKey: file.fieldKey,
        });
      }
      if (stored.sizeBytes !== file.sizeBytes) {
        throw new ValidationFailedError('File size does not match the upload', {
          fieldKey: file.fieldKey,
        });
      }
      tickets.push(ticket);
    }
    return tickets;
  }
}
