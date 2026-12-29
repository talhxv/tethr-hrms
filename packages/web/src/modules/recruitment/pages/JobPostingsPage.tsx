import { useMutation } from '@apollo/client';
import {
  formatDate,
  JOB_EMPLOYMENT_TYPE_LABELS,
  JOB_EMPLOYMENT_TYPES,
  JOB_SALARY_PERIODS,
  type JobEmploymentType,
  type JobSalaryPeriod,
} from '@hrms/shared';
import type { MainColorName } from '@hrms/ui';
import {
  IconAlertTriangle,
  IconBriefcase,
  IconExternalLink,
  IconPlus,
  IconRefresh,
} from '@tabler/icons-react';
import { useState } from 'react';

import { useQuery } from '../../../app/apollo-hooks';
import { StatusChip } from '../../../components/chip/StatusChip';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import { EmptyState } from '../../../components/empty-state/EmptyState';
import { focusFirstByName } from '../../../components/form/validation';
import { FieldGroup } from '../../../components/record-panel/FieldGroup';
import { FieldRow } from '../../../components/record-panel/FieldRow';
import { SidePanel } from '../../../components/side-panel/SidePanel';
import {
  DataTable,
  toViewColumns,
  type ColumnDefinition,
} from '../../../components/table/DataTable';
import { Tooltip } from '../../../components/tooltip/Tooltip';
import { useListView } from '../../../components/view-bar/useListView';
import { ViewBar } from '../../../components/view-bar/ViewBar';
import { useTheme } from '../../../providers/theme/useTheme';
import { CLIENTS_QUERY } from '../../clients/graphql/client.operations';
import { UNPUBLISH_JOB_POSTING_MUTATION } from '../graphql/ats.operations';
import {
  CREATE_JOB_POSTING_MUTATION,
  JOB_POSTINGS_DETAIL_QUERY,
  PUBLISH_JOB_POSTING_MUTATION,
  UPDATE_JOB_POSTING_MUTATION,
} from '../graphql/job-posting.operations';

// Where a live, listed posting appears. The careers page serves HRMS roles at
// the same /positions/<slug> path as its Notion roles.
const CAREERS_PAGE_URL = 'https://tethrhq.com/positions';

type JobPostingRecord = {
  readonly id: string;
  readonly title: string;
  readonly slug: string;
  readonly isPublished: boolean;
  readonly postedAt: string | null;
  readonly closesOn: string | null;
  readonly sourceHiringRequestId: string | null;
  readonly sourceOrganizationId: string;
  readonly description: string | null;
  readonly tagline: string | null;
  readonly responsibilities: readonly string[];
  readonly requirements: readonly string[];
  readonly note: string | null;
  readonly employmentType: JobEmploymentType | null;
  readonly location: string | null;
  readonly salaryMin: number | null;
  readonly salaryMax: number | null;
  readonly salaryCurrency: string | null;
  readonly salaryPeriod: JobSalaryPeriod | null;
  readonly publishSalaryRange: boolean;
  readonly listedOnWebsite: boolean;
  readonly applyUrl: string | null;
  readonly applyPath: string | null;
  // Applications received through the HRMS; an outside apply form's are not counted.
  readonly applicationCount: number;
};

type ClientRecord = {
  readonly id: string;
  readonly name: string;
  readonly workspaces: readonly { readonly id: string; readonly displayName: string }[];
};

type PostingDraft = {
  title: string;
  employmentType: string;
  location: string;
  tagline: string;
  description: string;
  responsibilities: string;
  requirements: string;
  note: string;
  salaryMin: string;
  salaryMax: string;
  salaryCurrency: string;
  salaryPeriod: string;
  publishSalaryRange: boolean;
  listedOnWebsite: boolean;
  closesOn: string;
  applyUrl: string;
  hireIntoOrganizationId: string;
};

type PanelMode = { readonly kind: 'create' } | { readonly kind: 'edit'; readonly id: string };

type PostingStatus = 'published' | 'closed' | 'unpublished';

const countFormat = new Intl.NumberFormat('en');

const applicantCountLabel = (count: number): string => {
  if (count === 0) return 'No applicants yet';
  return count === 1 ? '1 applicant' : `${countFormat.format(count)} applicants`;
};

// An outside apply form keeps its applications to itself, so a posting that
// uses one and has none in the HRMS says so instead of showing a misleading 0.
const usesOutsideFormOnly = (posting: JobPostingRecord): boolean =>
  posting.applyUrl !== null && posting.applicationCount === 0;

const statusOf = (posting: JobPostingRecord, today: string): PostingStatus => {
  if (!posting.isPublished) return 'unpublished';
  if (posting.closesOn !== null && posting.closesOn < today) return 'closed';
  return 'published';
};

const statusLabels: Record<PostingStatus, string> = {
  published: 'Published',
  closed: 'Closed',
  unpublished: 'Unpublished',
};

const statusColors: Record<PostingStatus, MainColorName> = {
  published: 'green',
  closed: 'gray',
  unpublished: 'amber',
};

const periodLabels: Record<JobSalaryPeriod, string> = {
  hour: 'Per hour',
  month: 'Per month',
  year: 'Per year',
};

const emptyDraft = (): PostingDraft => ({
  title: '',
  employmentType: 'fullTime',
  location: 'Remote',
  tagline: '',
  description: '',
  responsibilities: '',
  requirements: '',
  note: '',
  salaryMin: '',
  salaryMax: '',
  salaryCurrency: 'USD',
  salaryPeriod: 'month',
  publishSalaryRange: true,
  listedOnWebsite: true,
  closesOn: '',
  applyUrl: '',
  hireIntoOrganizationId: '',
});

const draftFrom = (posting: JobPostingRecord): PostingDraft => ({
  title: posting.title,
  employmentType: posting.employmentType ?? '',
  location: posting.location ?? '',
  tagline: posting.tagline ?? '',
  description: posting.description ?? '',
  responsibilities: posting.responsibilities.join('\n'),
  requirements: posting.requirements.join('\n'),
  note: posting.note ?? '',
  salaryMin: posting.salaryMin === null ? '' : String(posting.salaryMin),
  salaryMax: posting.salaryMax === null ? '' : String(posting.salaryMax),
  salaryCurrency: posting.salaryCurrency ?? '',
  salaryPeriod: posting.salaryPeriod ?? '',
  publishSalaryRange: posting.publishSalaryRange,
  listedOnWebsite: posting.listedOnWebsite,
  closesOn: posting.closesOn ?? '',
  applyUrl: posting.applyUrl ?? '',
  hireIntoOrganizationId: posting.sourceOrganizationId,
});

// One bullet per line; blank lines and leading "-" or "•" are dropped.
const toList = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.replace(/^\s*[-•*]\s*/, '').trim())
    .filter((line) => line !== '');

const toNumber = (text: string): number | null => {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed.replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
};

const contentInput = (draft: PostingDraft) => ({
  title: draft.title.trim(),
  employmentType: draft.employmentType || null,
  location: draft.location.trim() || null,
  tagline: draft.tagline.trim() || null,
  description: draft.description.trim() || null,
  responsibilities: toList(draft.responsibilities),
  requirements: toList(draft.requirements),
  note: draft.note.trim() || null,
  salaryMin: toNumber(draft.salaryMin),
  salaryMax: toNumber(draft.salaryMax),
  salaryCurrency: draft.salaryCurrency.trim().toUpperCase() || null,
  salaryPeriod: draft.salaryPeriod || null,
  publishSalaryRange: draft.publishSalaryRange,
  listedOnWebsite: draft.listedOnWebsite,
  closesOn: draft.closesOn || null,
  applyUrl: draft.applyUrl.trim() || null,
});

export const JobPostingsPage = () => {
  const { theme } = useTheme();
  const confirm = useConfirm();
  const { data, loading, error, refetch } = useQuery<{
    readonly jobPostings: readonly JobPostingRecord[];
  }>(JOB_POSTINGS_DETAIL_QUERY);
  const { data: clientsData } = useQuery<{ readonly clients: readonly ClientRecord[] }>(
    CLIENTS_QUERY,
  );
  const [createPosting] = useMutation(CREATE_JOB_POSTING_MUTATION);
  const [updatePosting] = useMutation(UPDATE_JOB_POSTING_MUTATION);
  const [publishPosting] = useMutation(PUBLISH_JOB_POSTING_MUTATION);
  const [unpublishPosting] = useMutation(UNPUBLISH_JOB_POSTING_MUTATION);
  const [mode, setMode] = useState<PanelMode | null>(null);
  const [draft, setDraft] = useState<PostingDraft>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const view = useListView({ routeKey: '/hiring/postings' });

  const postings = data?.jobPostings ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const selected =
    mode?.kind === 'edit' ? (postings.find((posting) => posting.id === mode.id) ?? null) : null;

  const workspaceOptions = [
    { value: '', label: 'Tethr' },
    ...(clientsData?.clients ?? []).flatMap((client) =>
      client.workspaces.map((workspace) => ({
        value: workspace.id,
        label:
          client.workspaces.length > 1 ? `${client.name} (${workspace.displayName})` : client.name,
      })),
    ),
  ];
  const workspaceLabel = (organizationId: string): string =>
    workspaceOptions.find((option) => option.value === organizationId)?.label ?? 'Tethr';

  const patch = (changes: Partial<PostingDraft>): void => {
    setDraft((current) => ({ ...current, ...changes }));
  };

  const startCreate = (): void => {
    setDraft(emptyDraft());
    setPanelError(null);
    setCopied(false);
    setMode({ kind: 'create' });
  };

  const openPosting = (posting: JobPostingRecord): void => {
    setDraft(draftFrom(posting));
    setPanelError(null);
    setCopied(false);
    setMode({ kind: 'edit', id: posting.id });
  };

  const closePanel = (): void => {
    setMode(null);
    setPanelError(null);
  };

  const validate = (): boolean => {
    if (draft.title.trim() === '') {
      setPanelError('Give the role a title before saving.');
      focusFirstByName(document.querySelector<HTMLElement>('.side-panel'), ['posting-title']);
      return false;
    }
    const min = toNumber(draft.salaryMin);
    const max = toNumber(draft.salaryMax);
    if (min !== null && max !== null && min > max) {
      setPanelError('The minimum pay is above the maximum.');
      focusFirstByName(document.querySelector<HTMLElement>('.side-panel'), ['posting-salary-min']);
      return false;
    }
    return true;
  };

  const run = async (work: () => Promise<void>): Promise<void> => {
    setSaving(true);
    setPanelError(null);
    try {
      await work();
    } catch (caught) {
      setPanelError(caught instanceof Error ? caught.message : 'Could not save the posting');
    } finally {
      setSaving(false);
    }
  };

  const onCreate = (publish: boolean): Promise<void> =>
    run(async () => {
      if (!validate()) return;
      const result = await createPosting({
        variables: {
          input: {
            ...contentInput(draft),
            hireIntoOrganizationId: draft.hireIntoOrganizationId || null,
            publish,
          },
        },
      });
      await refetch();
      const created = (result.data as { createJobPosting?: { id: string } } | null | undefined)
        ?.createJobPosting;
      if (created) setMode({ kind: 'edit', id: created.id });
    });

  const onSave = (posting: JobPostingRecord): Promise<void> =>
    run(async () => {
      if (!validate()) return;
      await updatePosting({
        variables: { input: { postingId: posting.id, ...contentInput(draft) } },
      });
      await refetch();
    });

  const onPublish = (posting: JobPostingRecord): Promise<void> =>
    run(async () => {
      await publishPosting({ variables: { postingId: posting.id } });
      await refetch();
    });

  const onUnpublish = async (posting: JobPostingRecord): Promise<void> => {
    const confirmed = await confirm({
      title: 'Unpublish this posting?',
      body: 'It stops accepting applications and disappears from tethrhq.com. You can publish it again later.',
      confirmLabel: 'Unpublish',
      tone: 'danger',
    });
    if (!confirmed) return;
    await run(async () => {
      await unpublishPosting({ variables: { postingId: posting.id } });
      await refetch();
    });
  };

  // Only a published posting has a link to hand out.
  const applyLink = (posting: JobPostingRecord): string | null => {
    if (!posting.isPublished) return null;
    if (posting.applyUrl) return posting.applyUrl;
    return posting.applyPath ? `${window.location.origin}${posting.applyPath}` : null;
  };

  const columns: readonly ColumnDefinition<JobPostingRecord>[] = [
    {
      key: 'title',
      header: 'Role',
      width: '30%',
      hideable: false,
      sortValue: (posting) => posting.title,
      render: (posting) => (
        <>
          <div className="employee-primary">{posting.title}</div>
          <div className="employee-secondary">
            {[
              posting.employmentType ? JOB_EMPLOYMENT_TYPE_LABELS[posting.employmentType] : null,
              posting.location,
            ]
              .filter(Boolean)
              .join(' · ') || '—'}
          </div>
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '14%',
      sortValue: (posting) => statusOf(posting, today),
      render: (posting) => {
        const status = statusOf(posting, today);
        return <StatusChip color={statusColors[status]} label={statusLabels[status]} />;
      },
    },
    {
      key: 'applicants',
      header: 'Applicants',
      width: '10%',
      sortValue: (posting) => posting.applicationCount,
      render: (posting) =>
        usesOutsideFormOnly(posting) ? (
          <span className="employee-secondary">Outside form</span>
        ) : (
          <span className="tabular-nums">{countFormat.format(posting.applicationCount)}</span>
        ),
    },
    {
      key: 'website',
      header: 'On tethrhq.com',
      width: '16%',
      sortValue: (posting) => (posting.listedOnWebsite ? 1 : 0),
      render: (posting) =>
        posting.listedOnWebsite
          ? statusOf(posting, today) === 'published'
            ? 'Listed'
            : 'Listed when published'
          : 'Not listed',
    },
    {
      key: 'source',
      header: 'Source',
      width: '14%',
      sortValue: (posting) => (posting.sourceHiringRequestId ? 1 : 0),
      render: (posting) => (posting.sourceHiringRequestId ? 'Hiring request' : 'Posted directly'),
    },
    {
      key: 'posted',
      header: 'Posted',
      width: '16%',
      sortValue: (posting) => posting.postedAt ?? '',
      render: (posting) => (posting.postedAt ? formatDate(posting.postedAt) : '—'),
    },
  ];

  const renderFields = (isCreate: boolean) => (
    <>
      <FieldGroup title="Role">
        <FieldRow
          alwaysEditing
          label="Title"
          name="posting-title"
          onChange={(value) => patch({ title: value })}
          required
          type="text"
          value={draft.title}
        />
        <FieldRow
          alwaysEditing
          label="Employment type"
          name="posting-employment-type"
          onChange={(value) => patch({ employmentType: value })}
          options={[
            { value: '', label: 'Not set' },
            ...JOB_EMPLOYMENT_TYPES.map((type) => ({
              value: type,
              label: JOB_EMPLOYMENT_TYPE_LABELS[type],
            })),
          ]}
          type="select"
          value={draft.employmentType}
        />
        <FieldRow
          alwaysEditing
          label="Location"
          name="posting-location"
          onChange={(value) => patch({ location: value })}
          type="text"
          value={draft.location}
        />
      </FieldGroup>

      <FieldGroup title="What candidates read">
        <FieldRow
          alwaysEditing
          label="Tagline"
          name="posting-tagline"
          onChange={(value) => patch({ tagline: value })}
          placeholder="One short line, e.g. “Systems built right.”"
          type="text"
          value={draft.tagline}
        />
        <div className="field">
          <label htmlFor="posting-description">Introduction</label>
          <textarea
            id="posting-description"
            name="posting-description"
            onChange={(event) => patch({ description: event.target.value })}
            value={draft.description}
          />
        </div>
        <div className="field">
          <label htmlFor="posting-responsibilities">What you’ll do (one point per line)</label>
          <textarea
            id="posting-responsibilities"
            name="posting-responsibilities"
            onChange={(event) => patch({ responsibilities: event.target.value })}
            value={draft.responsibilities}
          />
        </div>
        <div className="field">
          <label htmlFor="posting-requirements">What we need (one point per line)</label>
          <textarea
            id="posting-requirements"
            name="posting-requirements"
            onChange={(event) => patch({ requirements: event.target.value })}
            value={draft.requirements}
          />
        </div>
        <FieldRow
          alwaysEditing
          label="Note"
          name="posting-note"
          onChange={(value) => patch({ note: value })}
          placeholder="Optional, shown under the lists"
          type="text"
          value={draft.note}
        />
      </FieldGroup>

      <FieldGroup title="Pay">
        <FieldRow
          alwaysEditing
          inputMode="decimal"
          label="Minimum"
          min={0}
          name="posting-salary-min"
          onChange={(value) => patch({ salaryMin: value })}
          type="number"
          value={draft.salaryMin}
        />
        <FieldRow
          alwaysEditing
          inputMode="decimal"
          label="Maximum"
          min={0}
          name="posting-salary-max"
          onChange={(value) => patch({ salaryMax: value })}
          type="number"
          value={draft.salaryMax}
        />
        <FieldRow
          alwaysEditing
          label="Currency"
          name="posting-salary-currency"
          onChange={(value) => patch({ salaryCurrency: value })}
          placeholder="USD"
          spellCheck={false}
          type="text"
          value={draft.salaryCurrency}
        />
        <FieldRow
          alwaysEditing
          label="Period"
          name="posting-salary-period"
          onChange={(value) => patch({ salaryPeriod: value })}
          options={[
            { value: '', label: 'Not set' },
            ...JOB_SALARY_PERIODS.map((period) => ({ value: period, label: periodLabels[period] })),
          ]}
          type="select"
          value={draft.salaryPeriod}
        />
        <FieldRow
          alwaysEditing
          label="Show pay publicly"
          name="posting-publish-salary"
          onChange={(value) => patch({ publishSalaryRange: value === 'true' })}
          type="checkbox"
          value={draft.publishSalaryRange ? 'true' : 'false'}
        />
      </FieldGroup>

      <FieldGroup title="Applications">
        <FieldRow
          alwaysEditing
          label="Custom apply link"
          name="posting-apply-url"
          onChange={(value) => patch({ applyUrl: value })}
          placeholder="https://forms.gle/…"
          spellCheck={false}
          type="url"
          value={draft.applyUrl}
        />
        <p className="page-subtitle">
          {draft.applyUrl.trim() === ''
            ? 'Leave blank to use the HRMS application form.'
            : 'Applicants go to this link. Their applications won’t appear in the HRMS.'}
        </p>
      </FieldGroup>

      <FieldGroup title="Publishing">
        <FieldRow
          alwaysEditing
          label="Show on tethrhq.com"
          name="posting-listed"
          onChange={(value) => patch({ listedOnWebsite: value === 'true' })}
          type="checkbox"
          value={draft.listedOnWebsite ? 'true' : 'false'}
        />
        <FieldRow
          alwaysEditing
          label="Closes on"
          name="posting-closes-on"
          onChange={(value) => patch({ closesOn: value })}
          type="date"
          value={draft.closesOn}
        />
        {isCreate ? (
          <FieldRow
            alwaysEditing
            label="Hire into"
            name="posting-hire-into"
            onChange={(value) => patch({ hireIntoOrganizationId: value })}
            options={workspaceOptions}
            type="select"
            value={draft.hireIntoOrganizationId}
          />
        ) : (
          <FieldRow
            label="Hire into"
            name="posting-hire-into"
            readOnly
            type="text"
            value={workspaceLabel(draft.hireIntoOrganizationId)}
          />
        )}
      </FieldGroup>
    </>
  );

  const renderEditActions = (posting: JobPostingRecord) => {
    const status = statusOf(posting, today);
    const link = applyLink(posting);
    return (
      <>
        <div className="record-list">
          <div className="record-item">
            <div>
              <div className="employee-primary">
                {usesOutsideFormOnly(posting)
                  ? 'Applications go to the outside form'
                  : applicantCountLabel(posting.applicationCount)}
              </div>
              <div className="employee-secondary">
                {usesOutsideFormOnly(posting)
                  ? 'This count only includes applications sent through the HRMS.'
                  : 'Everyone who applied through the HRMS, at any stage.'}
              </div>
            </div>
          </div>
          {status === 'published' ? (
            <div className="record-item">
              <div>
                <div className="employee-primary">
                  {posting.listedOnWebsite
                    ? 'Published and listed on tethrhq.com'
                    : 'Published, shared by link only'}
                </div>
                {link ? <div className="employee-secondary"><code>{link}</code></div> : null}
              </div>
            </div>
          ) : null}
        </div>
        <div className="record-panel-actions record-panel-actions-wrap">
          <button
            className="button button-primary"
            disabled={saving}
            onClick={() => void onSave(posting)}
            type="button"
          >
            {saving ? 'Saving…' : 'Save changes'}
          </button>
          {posting.isPublished ? (
            <button
              className="button button-secondary"
              disabled={saving}
              onClick={() => void onUnpublish(posting)}
              type="button"
            >
              Unpublish
            </button>
          ) : posting.sourceHiringRequestId === null ? (
            <button
              className="button button-secondary"
              disabled={saving}
              onClick={() => void onPublish(posting)}
              type="button"
            >
              Publish
            </button>
          ) : null}
          {link ? (
            <button
              className="button button-secondary"
              onClick={() => {
                void navigator.clipboard.writeText(link).then(() => setCopied(true));
              }}
              type="button"
            >
              {copied ? 'Copied' : 'Copy apply link'}
            </button>
          ) : null}
          {status === 'published' && posting.listedOnWebsite ? (
            <a
              className="button button-secondary"
              href={`${CAREERS_PAGE_URL}/${posting.slug}`}
              rel="noreferrer"
              target="_blank"
            >
              <IconExternalLink
                aria-hidden="true"
                size={theme.icon.size.md}
                stroke={theme.icon.stroke.md}
              />
              View on tethrhq.com
            </a>
          ) : null}
        </div>
        {posting.sourceHiringRequestId !== null && !posting.isPublished ? (
          <p className="page-subtitle">
            This posting came from a hiring request. Publish it again from the request.
          </p>
        ) : null}
      </>
    );
  };

  return (
    <section className="list-with-panel">
      <section className="hiring-content" aria-labelledby="job-postings-title">
        <header className="page-header">
          <div>
            <h1 className="page-title" id="job-postings-title">
              Job postings
            </h1>
            <p className="page-subtitle">
              Post open roles here. Published roles switched on for the website appear on the
              tethrhq.com careers page.
            </p>
          </div>
          <div className="page-actions">
            <Tooltip label="Refresh postings">
              <button
                aria-label="Refresh postings"
                className="icon-button"
                onClick={() => void refetch()}
                type="button"
              >
                <IconRefresh aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
              </button>
            </Tooltip>
            <button className="button button-primary" onClick={startCreate} type="button">
              <IconPlus aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
              Post a job
            </button>
          </div>
        </header>

        <section className="table-shell" aria-label="Job postings">
          <ViewBar
            columns={toViewColumns(columns)}
            count={postings.length}
            filters={[]}
            view={view}
            viewLabel="All postings"
          />
          <DataTable
            columns={columns}
            emptyState={
              error ? (
                <EmptyState
                  icon={IconAlertTriangle}
                  title="Could not load job postings"
                  description="Is the API running, and are you still signed in?"
                />
              ) : (
                <EmptyState
                  icon={IconBriefcase}
                  title="No job postings yet"
                  description="Post a role and publish it to tethrhq.com straight away."
                  action={
                    <button className="button button-primary" onClick={startCreate} type="button">
                      <IconPlus aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
                      Post a job
                    </button>
                  }
                />
              )
            }
            getRowKey={(posting) => posting.id}
            hiddenColumns={view.hiddenColumns}
            loading={loading && !error}
            onHideColumn={view.hideColumn}
            onRowClick={openPosting}
            onSort={view.setSort}
            rows={error ? [] : postings}
            selectedRowKey={mode?.kind === 'edit' ? mode.id : null}
            sorts={view.sorts}
            tableClassName="data-table"
          />
        </section>
      </section>

      <SidePanel
        isOpen={mode !== null}
        onClose={closePanel}
        title={mode?.kind === 'create' ? 'Post a job' : 'Job posting'}
      >
        {mode?.kind === 'create' ? (
          <div>
            {renderFields(true)}
            {panelError ? (
              <p className="auth-error record-panel-error" role="alert">
                {panelError}
              </p>
            ) : null}
            <div className="record-panel-actions record-panel-actions-wrap">
              <button
                className="button button-primary"
                disabled={saving}
                onClick={() => void onCreate(true)}
                type="button"
              >
                {saving ? 'Posting…' : 'Post job'}
              </button>
              <button
                className="button button-secondary"
                disabled={saving}
                onClick={() => void onCreate(false)}
                type="button"
              >
                Save as draft
              </button>
              <button className="button button-secondary" onClick={closePanel} type="button">
                Cancel
              </button>
            </div>
          </div>
        ) : selected ? (
          <div>
            {renderFields(false)}
            {panelError ? (
              <p className="auth-error record-panel-error" role="alert">
                {panelError}
              </p>
            ) : null}
            {renderEditActions(selected)}
          </div>
        ) : null}
      </SidePanel>
    </section>
  );
};
