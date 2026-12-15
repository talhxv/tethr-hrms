import { toId, type FormId, type FormSubmissionId, type OrganizationId } from '@hrms/shared';

import type { StorageService } from '../../core/documents/storage.service';
import type { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import type { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';

import { FormDefinition } from './entities/form-definition.entity';
import { FormField } from './entities/form-field.entity';
import { FormLink } from './entities/form-link.entity';
import { FormSubmission } from './entities/form-submission.entity';
import { FormUploadTicket } from './entities/form-upload-ticket.entity';
import { FormRateLimiter } from './form-rate-limiter';
import { FormsService } from './forms.service';

const ORGANIZATION = toId<OrganizationId>('org-1');
const FORM = toId<FormId>('form-1');

const makeField = (overrides: Partial<FormField>): FormField =>
  ({
    id: `field-${overrides.fieldKey ?? 'x'}`,
    organizationId: ORGANIZATION,
    formId: FORM,
    fieldKey: 'fullName',
    label: 'Full name',
    type: 'text',
    required: false,
    options: [],
    sortOrder: 0,
    step: null,
    mapsTo: null,
    helpText: null,
    showWhen: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as FormField;

const buildService = (
  options: {
    existingForm?: FormDefinition | null;
    fields?: FormField[];
    ticket?: Partial<FormUploadTicket> | null;
    storedObject?: { sizeBytes: number } | null;
    submissions?: FormSubmission[];
    submission?: FormSubmission | null;
  } = {},
) => {
  const forms = {
    find: jest.fn().mockResolvedValue(options.existingForm ? [options.existingForm] : []),
    findOne: jest.fn().mockResolvedValue(options.existingForm ?? null),
    findById: jest.fn().mockImplementation((id: string) =>
      Promise.resolve(
        options.existingForm && options.existingForm.id === id ? options.existingForm : null,
      ),
    ),
    create: jest.fn((value: unknown) => ({ id: FORM, createdAt: new Date(), ...(value as object) })),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
  } as unknown as TenantScopedRepository<FormDefinition>;
  const fields = {
    find: jest.fn().mockResolvedValue(options.fields ?? []),
    create: jest.fn((value: unknown) => value),
    save: jest.fn((value: unknown) => Promise.resolve({ id: 'field-1', ...(value as object) })),
  } as unknown as TenantScopedRepository<FormField>;
  const submissions = {
    create: jest.fn((value: unknown) => ({ id: 'submission-1', ...(value as object) })),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
    find: jest.fn().mockResolvedValue(options.submissions ?? []),
    findById: jest.fn().mockResolvedValue(options.submission ?? null),
  } as unknown as TenantScopedRepository<FormSubmission>;
  const tickets = {
    findOne: jest.fn().mockResolvedValue(options.ticket ?? null),
    create: jest.fn((value: unknown) => value),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
  } as unknown as TenantScopedRepository<FormUploadTicket>;
  const links = {
    create: jest.fn((value: unknown) => value),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
  } as unknown as TenantScopedRepository<FormLink>;
  const manager = {
    create: jest.fn((_entity: unknown, value: unknown) => ({ id: 'submission-1', ...(value as object) })),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
    createQueryBuilder: jest.fn(() => ({
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
    })),
  };
  const dataSource = {
    transaction: jest.fn((work: (inner: unknown) => Promise<unknown>) => work(manager)),
  };
  const tenantContext = { getOrganizationId: jest.fn().mockReturnValue(ORGANIZATION) };
  const storage = {
    createSignedUpload: jest.fn().mockResolvedValue({
      storageKey: 'form-submissions/form-1/file.pdf',
      url: 'https://storage.test/upload',
      method: 'PUT',
      headers: [{ name: 'Content-Type', value: 'application/pdf' }],
      expiresAt: new Date('2026-01-01T00:15:00.000Z'),
    }),
    statObject: jest
      .fn()
      .mockImplementation((storageKey: string) =>
        Promise.resolve(
          options.storedObject === undefined
            ? storageKey.startsWith('form-submissions/')
              ? { sizeBytes: 2048 }
              : null
            : options.storedObject,
        ),
      ),
  } as unknown as StorageService;
  const publisher = {
    publish: jest.fn().mockResolvedValue(undefined),
    publishWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as DomainEventPublisher;
  const rateLimiter = new FormRateLimiter();
  const config = {
    get: jest.fn((key: string) => (key === 'FORM_SUBMIT_LIMIT_PER_10_MIN' ? 10 : 30)),
  };

  return {
    service: new FormsService(
      forms,
      fields,
      submissions,
      tickets,
      links,
      dataSource as never,
      tenantContext as never,
      storage,
      publisher,
      rateLimiter,
      config as never,
    ),
    forms,
    fields,
    submissions,
    tickets,
    manager,
    dataSource,
    storage,
    publisher,
    rateLimiter,
  };
};

describe('FormsService', () => {
  it('creates a form with ordered fields and projection targets', async () => {
    const { service, fields } = buildService();

    const record = await service.createForm({
      name: 'Application form',
      slug: 'application',
      target: 'application',
      status: 'published',
      fields: [
        { fieldKey: 'fullName', label: 'Full name', type: 'text', required: true, mapsTo: 'candidate.fullName' },
        { fieldKey: 'email', label: 'Email', type: 'email', required: true, mapsTo: 'candidate.email' },
      ],
    });

    expect(record.form.slug).toBe('application');
    expect(record.fields).toHaveLength(2);
    expect(fields.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ sortOrder: 0, mapsTo: 'candidate.fullName', required: true }),
    );
    expect(fields.create).toHaveBeenNthCalledWith(2, expect.objectContaining({ sortOrder: 1 }));
    // A field without an explicit step stays on the form's single page.
    expect(fields.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ step: null }),
    );
  });

  it('rejects malformed field definitions', async () => {
    const { service } = buildService();

    await expect(
      service.createForm({
        name: 'Broken',
        slug: 'broken',
        fields: [{ fieldKey: 'Bad Key', label: 'Bad', type: 'text' }],
      }),
    ).rejects.toThrow('camelCase');
    await expect(
      service.createForm({
        name: 'Broken',
        slug: 'broken',
        fields: [{ fieldKey: 'choice', label: 'Choice', type: 'select', options: [] }],
      }),
    ).rejects.toThrow('at least one option');
  });

  it('seeds the application form once and reuses it afterwards', async () => {
    const fresh = buildService();
    const created = await fresh.service.ensureApplicationForm();
    expect(created.fields).toHaveLength(14);
    expect(created.fields[5].fieldKey).toBe('resume');
    expect(created.fields[5].type).toBe('file');
    expect(created.fields[0].mapsTo).toBe('candidate.fullName');

    const existing = buildService({
      existingForm: {
        id: FORM,
        organizationId: ORGANIZATION,
        name: 'Application form',
        slug: 'application',
        status: 'published',
        target: 'application',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as FormDefinition,
      fields: [makeField({ fieldKey: 'fullName' })],
    });
    const reused = await existing.service.ensureApplicationForm();
    expect(reused.fields).toHaveLength(1);
    expect(existing.forms.create).not.toHaveBeenCalled();
  });

  it('seeds the employee intake form once and reuses it afterwards', async () => {
    const fresh = buildService();
    const created = await fresh.service.ensureEmployeeIntakeForm();
    expect(created.form.slug).toBe('employee-intake');
    expect(created.form.target).toBe('employeeIntake');
    expect(created.form.status).toBe('published');
    expect(created.fields).toHaveLength(24);

    const existing = buildService({
      existingForm: {
        id: FORM,
        organizationId: ORGANIZATION,
        name: 'Employee onboarding intake',
        slug: 'employee-intake',
        status: 'published',
        target: 'employeeIntake',
        createdAt: new Date(),
        updatedAt: new Date(),
      } as FormDefinition,
      fields: [makeField({ fieldKey: 'firstName', step: 1 })],
    });
    const reused = await existing.service.ensureEmployeeIntakeForm();
    expect(reused.fields.length).toBeGreaterThanOrEqual(1);
    expect(existing.forms.create).not.toHaveBeenCalled();
    // An older form gets the questions added to the template since, once.
    expect(existing.fields.save).toHaveBeenCalledWith(
      expect.objectContaining({ fieldKey: 'hasBankAlHabibAccount', formId: FORM }),
    );
  });

  it('lays the intake template out as four steps with grounded projection targets', async () => {
    const fresh = buildService();
    const created = await fresh.service.ensureEmployeeIntakeForm();
    const byKey = new Map(created.fields.map((field) => [field.fieldKey, field]));

    // Step 1 — personal: names, DOB, email and phone; the national ID and
    // gender stay answers-only.
    expect(byKey.get('firstName')).toMatchObject({
      step: 1,
      required: true,
      mapsTo: 'employee.firstName',
    });
    expect(byKey.get('lastName')).toMatchObject({ step: 1, required: true, mapsTo: 'employee.lastName' });
    expect(byKey.get('dateOfBirth')).toMatchObject({ step: 1, required: true, mapsTo: 'employee.dateOfBirth' });
    expect(byKey.get('personalEmail')).toMatchObject({ step: 1, required: true, mapsTo: 'employee.workEmail' });
    expect(byKey.get('phoneNumber')).toMatchObject({ step: 1, required: true, mapsTo: null });
    expect(byKey.get('nationalId')).toMatchObject({ step: 1, required: true, mapsTo: null });
    expect(byKey.get('gender')).toMatchObject({ step: 1, required: false, mapsTo: null });
    expect(byKey.get('gender')?.options.length).toBeGreaterThan(0);

    // Step 2 — residence: answers only (the Employee spine has no address).
    for (const fieldKey of ['addressLine1', 'city', 'country']) {
      expect(byKey.get(fieldKey)).toMatchObject({ step: 2, required: true, mapsTo: null });
    }
    expect(byKey.get('postalCode')).toMatchObject({ step: 2, required: false, mapsTo: null });

    // Step 3 — emergency contact and bank: answers only.
    for (const fieldKey of [
      'emergencyContactName',
      'emergencyContactRelation',
      'emergencyContactPhoneNumber',
      'bankName',
      'bankAccountNumber',
    ]) {
      expect(byKey.get(fieldKey)).toMatchObject({ step: 3, required: true, mapsTo: null });
    }

    // Step 4 — documents and start: only the start date projects (onto the
    // hireDate the employee create input takes).
    expect(byKey.get('curriculumVitae')).toMatchObject({ step: 4, type: 'file', required: false, mapsTo: null });
    expect(byKey.get('idDocument')).toMatchObject({ step: 4, type: 'file', required: false, mapsTo: null });
    expect(byKey.get('expectedStartDate')).toMatchObject({ step: 4, required: false, mapsTo: 'employee.hireDate' });
    expect(byKey.get('notes')).toMatchObject({ step: 4, required: false, mapsTo: null });

    // Every field carries a 1-based step: the intake form is multi-step.
    expect(created.fields.every((field) => field.step !== null && field.step >= 1)).toBe(true);

    // Bank: the Bank Al Habib question first. "Yes" asks for that account,
    // "No" for the account the first salary goes to until it opens.
    const hasAccount = { fieldKey: 'hasBankAlHabibAccount', equals: 'Yes' };
    const noAccount = { fieldKey: 'hasBankAlHabibAccount', equals: 'No' };
    const keys = created.fields.map((field) => field.fieldKey);
    expect(keys.slice(keys.indexOf('hasBankAlHabibAccount'), keys.indexOf('bankAccountNumber') + 1)).toEqual([
      'hasBankAlHabibAccount',
      'bankAlHabibAccountNumber',
      'bankBranchAddress',
      'bankBranchCode',
      'bankName',
      'bankAccountNumber',
    ]);
    expect(byKey.get('hasBankAlHabibAccount')?.showWhen).toBeNull();
    expect(byKey.get('bankAlHabibAccountNumber')).toMatchObject({ required: true, showWhen: hasAccount });
    expect(byKey.get('bankBranchAddress')?.showWhen).toEqual(hasAccount);
    expect(byKey.get('bankBranchCode')?.showWhen).toEqual(hasAccount);
    expect(byKey.get('bankName')?.showWhen).toEqual(noAccount);
    expect(byKey.get('bankAccountNumber')?.showWhen).toEqual(noAccount);
  });

  it('refuses a field that depends on a later or unknown field', async () => {
    const { service } = buildService();
    await expect(
      service.createForm({
        name: 'Bank details',
        slug: 'bank-details',
        fields: [
          {
            fieldKey: 'bankBranchCode',
            label: 'Branch code',
            type: 'text',
            showWhen: { fieldKey: 'hasAccount', equals: 'Yes' },
          },
          { fieldKey: 'hasAccount', label: 'Has account', type: 'select', options: ['Yes', 'No'] },
        ],
      }),
    ).rejects.toThrow('A field can only depend on an earlier field');
  });

  it('skips questions the respondent was not asked and drops their answers', async () => {
    const intake = {
      id: FORM,
      organizationId: ORGANIZATION,
      name: 'Employee onboarding intake',
      slug: 'employee-intake',
      status: 'published' as const,
      target: 'employeeIntake' as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as FormDefinition;
    const hasAccount = { fieldKey: 'hasBankAlHabibAccount', equals: 'Yes' };
    const { service, manager } = buildService({
      existingForm: intake,
      fields: [
        makeField({ fieldKey: 'bankName', label: 'Bank name', required: true }),
        makeField({
          fieldKey: 'hasBankAlHabibAccount',
          label: 'Do you have a Bank Al Habib account?',
          type: 'select',
          options: ['Yes', 'No'],
          required: true,
          sortOrder: 1,
        }),
        makeField({
          fieldKey: 'bankBranchCode',
          label: 'Bank Al Habib branch code',
          required: true,
          sortOrder: 2,
          showWhen: hasAccount,
        }),
      ],
    });

    // No account: the required branch code is not asked, and a stale answer
    // from before they switched to "No" is not stored.
    await service.submitForm({
      formId: FORM,
      data: {
        answers: { bankName: 'Meezan Bank', hasBankAlHabibAccount: 'No', bankBranchCode: '0042' },
        files: [],
        metadata: {},
      },
      rateLimitKey: 'no-account',
    });
    expect(manager.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        answers: { bankName: 'Meezan Bank', hasBankAlHabibAccount: 'No' },
      }),
    );

    // With an account, the branch code is asked and required.
    await expect(
      service.submitForm({
        formId: FORM,
        data: {
          answers: { bankName: 'Bank Al Habib', hasBankAlHabibAccount: 'Yes' },
          files: [],
          metadata: {},
        },
        rateLimitKey: 'has-account',
      }),
    ).rejects.toThrow('Bank Al Habib branch code is required');
  });

  it('lists a form\'s submissions newest first through the scoped repository', async () => {
    const { service, submissions } = buildService();

    await service.listSubmissions(FORM);

    expect(submissions.find).toHaveBeenCalledWith({
      where: { formId: FORM },
      order: { submittedAt: 'DESC' },
    });
  });

  it('returns a submission by id and refuses an unknown one', async () => {
    const stored = {
      id: 'submission-9',
      organizationId: ORGANIZATION,
      createdAt: new Date(),
      updatedAt: new Date(),
      formId: FORM,
      answers: { firstName: 'Ada' },
      files: [],
      status: 'pending',
      statusReason: null,
      submittedAt: new Date(),
      metadata: {},
      targetRefType: null,
      targetRefId: null,
    } as FormSubmission;
    const found = buildService({ submission: stored });
    await expect(
      found.service.getSubmissionById(toId<FormSubmissionId>('submission-9')),
    ).resolves.toBe(stored);

    const missing = buildService({ submission: null });
    await expect(
      missing.service.getSubmissionById(toId<FormSubmissionId>('submission-404')),
    ).rejects.toThrow('Form submission not found');
  });

  it('validates required answers and publishes form.submitted', async () => {
    const published = {
      id: FORM,
      organizationId: ORGANIZATION,
      name: 'Application form',
      slug: 'application',
      status: 'published' as const,
      target: 'application' as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as FormDefinition;
    const { service, manager, publisher } = buildService({
      existingForm: published,
      fields: [
        makeField({ fieldKey: 'fullName', label: 'Full name', required: true }),
        makeField({ fieldKey: 'email', label: 'Email', required: true, type: 'email', sortOrder: 1 }),
      ],
    });

    await expect(
      service.submitForm({
        formId: FORM,
        data: { answers: { fullName: 'Ada' }, files: [], metadata: {} },
        rateLimitKey: 'test',
      }),
    ).rejects.toThrow('Email is required');

    const submission = await service.submitForm({
      formId: FORM,
      data: {
        answers: { fullName: 'Ada', email: 'ada@example.com' },
        files: [],
        metadata: { ip: '127.0.0.1' },
      },
      rateLimitKey: 'test',
    });

    expect(submission.id).toBe('submission-1');
    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ formId: FORM, answers: { fullName: 'Ada', email: 'ada@example.com' } }),
    );
    expect(publisher.publishWithin).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({
        name: 'form.submitted',
        payload: expect.objectContaining({ formId: FORM, target: 'application' }),
      }),
    );
  });

  it('refuses a malformed email before the submission is stored', async () => {
    const published = {
      id: FORM,
      organizationId: ORGANIZATION,
      name: 'Application form',
      slug: 'application',
      status: 'published' as const,
      target: 'application' as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as FormDefinition;
    const { service, manager, publisher } = buildService({
      existingForm: published,
      fields: [
        makeField({ fieldKey: 'fullName', label: 'Full name', required: true }),
        makeField({ fieldKey: 'email', label: 'Email', required: true, type: 'email', sortOrder: 1 }),
      ],
    });

    await expect(
      service.submitForm({
        formId: FORM,
        data: { answers: { fullName: 'Ada', email: 'not-an-email' }, files: [], metadata: {} },
        rateLimitKey: 'test',
      }),
    ).rejects.toThrow('Email must be a valid email address');
    expect(manager.save).not.toHaveBeenCalled();
    expect(publisher.publishWithin).not.toHaveBeenCalled();
  });

  it('keeps accepting the dotted-domain shapes the previous pattern accepted', async () => {
    const published = {
      id: FORM,
      organizationId: ORGANIZATION,
      name: 'Application form',
      slug: 'application',
      status: 'published' as const,
      target: 'application' as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as FormDefinition;
    const { service } = buildService({
      existingForm: published,
      fields: [
        makeField({ fieldKey: 'fullName', label: 'Full name', required: true }),
        makeField({ fieldKey: 'email', label: 'Email', required: true, type: 'email', sortOrder: 1 }),
      ],
    });

    const submission = await service.submitForm({
      formId: FORM,
      data: { answers: { fullName: 'Ada', email: 'a@b..c' }, files: [], metadata: {} },
      rateLimitKey: 'test',
    });

    expect(submission.id).toBe('submission-1');
  });

  it('refuses files that were not uploaded through this form', async () => {
    const published = {
      id: FORM,
      organizationId: ORGANIZATION,
      name: 'Application form',
      slug: 'application',
      status: 'published' as const,
      target: 'application' as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as FormDefinition;
    const { service } = buildService({
      existingForm: published,
      fields: [makeField({ fieldKey: 'resume', type: 'file', required: true })],
      ticket: null,
    });

    await expect(
      service.submitForm({
        formId: FORM,
        data: {
          answers: {},
          files: [
            {
              fieldKey: 'resume',
              storageKey: 'form-submissions/form-1/cv.pdf',
              fileName: 'cv.pdf',
              contentType: 'application/pdf',
              sizeBytes: 2048,
            },
          ],
          metadata: {},
        },
        rateLimitKey: 'test',
      }),
    ).rejects.toThrow('was not uploaded through this form');
  });

  it('refuses a file whose bytes are not in storage', async () => {
    const published = {
      id: FORM,
      organizationId: ORGANIZATION,
      name: 'Application form',
      slug: 'application',
      status: 'published' as const,
      target: 'application' as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as FormDefinition;
    const { service } = buildService({
      existingForm: published,
      fields: [makeField({ fieldKey: 'resume', type: 'file', required: true })],
      ticket: {
        id: 'ticket-1',
        formId: FORM,
        fieldKey: 'resume',
        storageKey: 'form-submissions/form-1/cv.pdf',
        sizeBytes: '2048',
        expiresAt: new Date(Date.now() + 60_000),
        usedAt: null,
      } as unknown as FormUploadTicket,
      storedObject: null,
    });

    await expect(
      service.submitForm({
        formId: FORM,
        data: {
          answers: {},
          files: [
            {
              fieldKey: 'resume',
              storageKey: 'form-submissions/form-1/cv.pdf',
              fileName: 'cv.pdf',
              contentType: 'application/pdf',
              sizeBytes: 2048,
            },
          ],
          metadata: {},
        },
        rateLimitKey: 'test',
      }),
    ).rejects.toThrow('was not found in storage');
  });

  it('limits repeated submissions per key', () => {
    const limiter = new FormRateLimiter();
    for (let index = 0; index < 6; index += 1) {
      limiter.consume('form:ip', 6, 60_000);
    }
    expect(() => limiter.consume('form:ip', 6, 60_000)).toThrow('Too many submissions');
    expect(() => limiter.consume('form:other-ip', 6, 60_000)).not.toThrow();
  });
});
