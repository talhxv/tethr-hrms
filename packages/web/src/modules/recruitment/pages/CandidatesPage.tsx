import { useLazyQuery, useMutation } from '@apollo/client';
import {
  APPLICATION_OUTCOMES,
  APPLICATION_STAGES,
  formatDate,
  formatMoney,
  type ApplicationOutcome,
  type ApplicationStage,
} from '@hrms/shared';
import type { MainColorName } from '@hrms/ui';
import {
  IconAlertTriangle,
  IconChevronRight,
  IconFileText,
  IconFilterOff,
  IconPlus,
  IconRefresh,
  IconUsers,
} from '@tabler/icons-react';
import { useState, type FormEvent } from 'react';

import { useQuery } from '../../../app/apollo-hooks';
import { StatusChip } from '../../../components/chip/StatusChip';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import { EmptyState } from '../../../components/empty-state/EmptyState';
import { Modal } from '../../../components/modal/Modal';
import { FieldGroup } from '../../../components/record-panel/FieldGroup';
import { FieldRow } from '../../../components/record-panel/FieldRow';
import { useInlineCreate } from '../../../components/record-panel/useInlineCreate';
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
import { useAuth } from '../../auth/hooks/useAuth';
import {
  EmployeeExitFields,
  emptyEmployeeExit,
  type EmployeeExitDraft,
} from '../../employees/components/EmployeeExitFields';
import { exitTypeLabels, toSeparationType } from '../../employees/employee.shared';
import { PreHireOnboardingPanel } from '../../onboarding/components/PreHireOnboardingPanel';
import { CONTRACTS_TO_SEND_QUERY } from '../../onboarding/graphql/onboarding.operations';
import { OfferForm, type OfferFormValues } from '../components/OfferForm';
import {
  ACCEPT_OFFER_MUTATION,
  CANDIDATE_DELETION_CHECK_QUERY,
  CANDIDATE_DETAIL_QUERY,
  CANDIDATES_QUERY,
  CREATE_CANDIDATE_MUTATION,
  CREATE_OFFER_MUTATION,
  DECLINE_OFFER_MUTATION,
  DELETE_CANDIDATE_MUTATION,
  OFFERS_QUERY,
  SEND_OFFER_MUTATION,
  UPDATE_APPLICATION_MUTATION,
  WITHDRAW_OFFER_MUTATION,
} from '../graphql/ats.operations';

type CandidateRecord = {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly phone: string | null;
  readonly linkedin: string | null;
  readonly portfolio: string | null;
  readonly source: string;
  readonly createdAt: string;
  readonly applicationCount: number;
  readonly stage: ApplicationStage | null;
};

// Where one of the candidate's hires stands before deleting them: unused
// (undone with them), active (an employee now, to be made inactive) or
// inactive (an employee already inactive, whose record stays).
type CandidateHire = {
  readonly employeeNumber: string;
  readonly fullName: string;
  readonly exitType: string | null;
  readonly standing: 'unused' | 'active' | 'inactive';
};

type KeptEmployee = Omit<CandidateHire, 'standing'>;

type DeletedCandidateResult = {
  readonly removedEmployeeNumbers: readonly string[];
  readonly keptEmployees: readonly KeptEmployee[];
};

// "Alex Morgan was deleted. Their employee record (TE-TET-0008) stays, marked
// inactive (Didn’t join)."
const deletedMessage = (candidateName: string, result: DeletedCandidateResult): string => {
  const parts = [`${candidateName} was deleted.`];
  if (result.removedEmployeeNumbers.length > 0) {
    parts.push(`Employee ID ${result.removedEmployeeNumbers.join(', ')} is free again.`);
  }
  for (const employee of result.keptEmployees) {
    const exitType = toSeparationType(employee.exitType);
    parts.push(
      `Their employee record (${employee.employeeNumber}) stays, marked inactive${
        exitType ? ` (${exitTypeLabels[exitType]})` : ''
      }.`,
    );
  }
  return parts.join(' ');
};

type ApplicationRecord = {
  readonly id: string;
  readonly jobPostingTitle: string;
  readonly stage: ApplicationStage;
  readonly outcome: ApplicationOutcome;
  readonly onHold: boolean;
  readonly holdReason: string | null;
  readonly expectedSalary: number | null;
  readonly salaryCurrency: string | null;
  // The employer's currency, which the offer is made in.
  readonly offerCurrency: string;
  readonly currentTitle: string | null;
  readonly yearsExperience: number | null;
  readonly location: string | null;
  readonly skills: string | null;
  readonly coverNote: string | null;
  readonly manualRating: number | null;
  readonly notes: string | null;
  readonly hasResume: boolean;
  readonly cvParse: {
    readonly status: string;
    readonly provider: string | null;
    readonly parsedAt: string | null;
    readonly score: number | null;
  } | null;
  readonly createdAt: string;
};

type CandidateDetail = CandidateRecord & { readonly applications: readonly ApplicationRecord[] };

// The AI parse seam is deliberately a stub; surface its state plainly instead
// of showing nothing while every row sits pending forever.
const cvParseLabel = (parse: ApplicationRecord['cvParse']): string | null => {
  if (!parse) return null;
  if (parse.status === 'parsed') {
    return parse.score === null ? 'AI parse ready' : `AI score ${parse.score}`;
  }
  if (parse.status === 'failed') return 'AI parse failed';
  return 'Awaiting AI parsing';
};

type OfferRecord = {
  readonly id: string;
  readonly applicationId: string;
  readonly baseSalary: number;
  readonly salaryCurrency: string;
  readonly startDate: string;
  readonly probationDays: number | null;
  readonly noticePeriodDays: number | null;
  readonly status: 'draft' | 'sent' | 'accepted' | 'declined' | 'withdrawn';
  readonly hiredEmployeeId: string | null;
  readonly notes: string | null;
};

// Offers that have ended without a hire: kept as history, folded away.
const isPastOffer = (offer: OfferRecord): boolean =>
  offer.status === 'withdrawn' || offer.status === 'declined';

// HR moves an application along this ladder; the labels are the words HR uses
// out loud, not the stage keys the API stores.
const stageLabels: Record<ApplicationStage, string> = {
  screening: 'Candidate',
  shortlisted: 'Shortlisted',
  interviewing: 'Interview',
  offer: 'Offer',
  hired: 'Hired',
};

const stageColors: Record<ApplicationStage, MainColorName> = {
  screening: 'gray',
  shortlisted: 'amber',
  interviewing: 'sky',
  offer: 'violet',
  hired: 'green',
};

const outcomeColors: Record<ApplicationOutcome, MainColorName> = {
  active: 'blue',
  rejected: 'gray',
  withdrawn: 'amber',
  hired: 'green',
};

const outcomeLabels: Record<ApplicationOutcome, string> = {
  active: 'Active',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  hired: 'Hired',
};

type CandidateDraft = {
  fullName: string;
  email: string;
  phone: string;
  linkedin: string;
  portfolio: string;
};

const emptyCandidateDraft = (): CandidateDraft => ({
  fullName: '',
  email: '',
  phone: '',
  linkedin: '',
  portfolio: '',
});

type ContractToSend = {
  readonly offerId: string;
  readonly candidateId: string;
  readonly candidateName: string;
  readonly personalEmail: string;
  readonly jobTitle: string;
  readonly employerName: string;
  readonly contractUrl: string | null;
};

// Contracts are made in the background after a hire sends their details, so
// the list refreshes on its own while the page is open.
const CONTRACTS_POLL_MS = 60_000;

export const CandidatesPage = () => {
  const { theme } = useTheme();
  const confirm = useConfirm();
  const { data, loading, error, refetch } = useQuery<{
    readonly candidates: readonly CandidateRecord[];
  }>(CANDIDATES_QUERY);
  const [loadDetail, { data: detailData, loading: detailLoading }] = useLazyQuery<{
    readonly candidate: CandidateDetail;
  }>(CANDIDATE_DETAIL_QUERY, { fetchPolicy: 'network-only' });
  const [createCandidate] = useMutation(CREATE_CANDIDATE_MUTATION);
  const [updateApplication] = useMutation(UPDATE_APPLICATION_MUTATION);
  const { data: offersData, refetch: refetchOffers } = useQuery<{
    readonly offers: readonly OfferRecord[];
  }>(OFFERS_QUERY);
  const [createOffer, { loading: creatingOffer }] = useMutation(CREATE_OFFER_MUTATION);
  const [sendOffer] = useMutation(SEND_OFFER_MUTATION);
  const [acceptOffer, { loading: acceptingOffer }] = useMutation(ACCEPT_OFFER_MUTATION);
  const [withdrawOffer] = useMutation(WITHDRAW_OFFER_MUTATION);
  const [declineOffer] = useMutation(DECLINE_OFFER_MUTATION);
  const [deleteCandidateMutation, { loading: deletingCandidate }] = useMutation<{
    readonly deleteCandidate: DeletedCandidateResult;
  }>(DELETE_CANDIDATE_MUTATION);
  const [checkDeletion, { loading: checkingDeletion }] = useLazyQuery<{
    readonly candidateDeletionCheck: readonly CandidateHire[];
  }>(CANDIDATE_DELETION_CHECK_QUERY, { fetchPolicy: 'network-only' });
  // Deleting a candidate who is an employee now: asks why they are leaving.
  // The prompt outlives `exitOpen` so the dialog keeps its text while closing.
  const [exitPrompt, setExitPrompt] = useState<{
    readonly candidate: CandidateDetail;
    readonly employees: readonly CandidateHire[];
  } | null>(null);
  const [exitOpen, setExitOpen] = useState(false);
  const [exitDraft, setExitDraft] = useState<EmployeeExitDraft>(() => emptyEmployeeExit('didNotJoin'));
  const [exitError, setExitError] = useState<string | null>(null);
  const { user } = useAuth();
  // Same roles the API grants candidate:delete to.
  const canDeleteCandidates =
    user?.roleKeys?.includes('tethrAdmin') === true || user?.roleKeys?.includes('tethrHr') === true;
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletedNotice, setDeletedNotice] = useState<string | null>(null);
  const [statusSavingId, setStatusSavingId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<{ id: string; message: string } | null>(null);
  const [offerFormFor, setOfferFormFor] = useState<string | null>(null);
  const [offerError, setOfferError] = useState<string | null>(null);
  const offers = offersData?.offers ?? [];
  const { data: contractsData, refetch: refetchContracts } = useQuery<{
    readonly contractsToSend: readonly ContractToSend[];
  }>(CONTRACTS_TO_SEND_QUERY, { pollInterval: CONTRACTS_POLL_MS });
  const contractsToSend = contractsData?.contractsToSend ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [applicationDrafts, setApplicationDrafts] = useState<
    Record<string, { stage: ApplicationStage; outcome: ApplicationOutcome; rating: string }>
  >({});
  const view = useListView({ routeKey: '/hiring/candidates' });
  const candidates = data?.candidates ?? [];
  const detail = detailData?.candidate ?? null;

  const create = useInlineCreate<CandidateDraft, { id: string }>({
    createEmptyDraft: emptyCandidateDraft,
    isComplete: (draft) => draft.fullName.trim() !== '' && draft.email.trim() !== '',
    requiredFieldNames: ['candidate-full-name', 'candidate-email'],
    incompleteMessage: 'Enter a full name and email before adding the candidate.',
    createRecord: async (draft) => {
      const result = await createCandidate({
        variables: {
          input: {
            fullName: draft.fullName.trim(),
            email: draft.email.trim(),
            phone: draft.phone || undefined,
            linkedin: draft.linkedin || undefined,
            portfolio: draft.portfolio || undefined,
          },
        },
      });
      await refetch();
      return result.data?.createCandidate ?? null;
    },
    onCreated: (record) => {
      setSelectedId(record.id);
      void loadDetail({ variables: { id: record.id } });
    },
  });

  const columns: readonly ColumnDefinition<CandidateRecord>[] = [
    {
      key: 'name',
      header: 'Candidate',
      width: '34%',
      hideable: false,
      sortValue: (candidate) => candidate.fullName,
      render: (candidate) => (
        <>
          <div className="employee-primary">{candidate.fullName}</div>
          <div className="employee-secondary">{candidate.email}</div>
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '14%',
      sortValue: (candidate) => (candidate.stage === null ? '' : stageLabels[candidate.stage]),
      render: (candidate) =>
        candidate.stage === null ? (
          '—'
        ) : (
          <StatusChip
            color={stageColors[candidate.stage]}
            label={stageLabels[candidate.stage]}
          />
        ),
    },
    {
      key: 'phone',
      header: 'Phone',
      width: '14%',
      sortValue: (candidate) => candidate.phone ?? '',
      render: (candidate) => candidate.phone ?? '—',
    },
    {
      key: 'source',
      header: 'Source',
      width: '14%',
      sortValue: (candidate) => candidate.source,
      render: (candidate) => (candidate.source === 'manual' ? 'Added by hand' : 'Application form'),
    },
    {
      key: 'applications',
      header: 'Applications',
      width: '14%',
      align: 'right',
      sortValue: (candidate) => candidate.applicationCount,
      render: (candidate) => candidate.applicationCount,
    },
    {
      key: 'created',
      header: 'Added',
      width: '16%',
      sortValue: (candidate) => candidate.createdAt,
      render: (candidate) => formatDate(candidate.createdAt),
    },
  ];

  const openCandidateById = (candidateId: string): void => {
    if (create.draft !== null) create.discard();
    setSelectedId(candidateId);
    setDeleteError(null);
    setDeletedNotice(null);
    void loadDetail({ variables: { id: candidateId } });
  };

  const finishDelete = async (candidate: CandidateDetail, result: DeletedCandidateResult): Promise<void> => {
    setSelectedId(null);
    setDeletedNotice(deletedMessage(candidate.fullName, result));
    await Promise.all([refetch(), refetchOffers(), refetchContracts()]);
  };

  // Removes the candidate and everything about them. A hire that has not
  // started is undone too. Someone who is an employee now is never deleted:
  // HR is told first, and they are made inactive with the reason HR gives
  // (or, if already inactive, their employee record simply stays).
  const deleteCandidate = async (candidate: CandidateDetail): Promise<void> => {
    setDeleteError(null);
    setDeletedNotice(null);
    let hires: readonly CandidateHire[];
    try {
      const check = await checkDeletion({ variables: { candidateId: candidate.id } });
      if (check.error) throw check.error;
      hires = check.data?.candidateDeletionCheck ?? [];
    } catch (caught) {
      setDeleteError(caught instanceof Error ? caught.message : 'Could not check the candidate');
      return;
    }

    const employees = hires.filter((hire) => hire.standing === 'active');
    if (employees.length > 0) {
      setExitDraft(emptyEmployeeExit('didNotJoin'));
      setExitError(null);
      setExitPrompt({ candidate, employees });
      setExitOpen(true);
      return;
    }

    const inactive = hires.filter((hire) => hire.standing === 'inactive');
    const unused = hires.some((hire) => hire.standing === 'unused');
    const confirmed = await confirm({
      title: `Delete ${candidate.fullName}?`,
      body:
        inactive.length > 0
          ? `They are an employee (${inactive.map((hire) => hire.employeeNumber).join(', ')}) who is already inactive, so their employee record stays. This deletes their applications, offers, interviews and documents. This cannot be undone.`
          : unused
            ? 'This removes their applications, offers, onboarding, documents and portal login. They accepted an offer but have not started, so their employee record and employee ID are removed too. This cannot be undone.'
            : 'This removes their applications, offers, onboarding, documents and portal login. This cannot be undone.',
      confirmLabel: 'Delete candidate',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      const result = await deleteCandidateMutation({
        variables: { candidateId: candidate.id, keepEmployees: inactive.length > 0 },
      });
      if (result.data) await finishDelete(candidate, result.data.deleteCandidate);
    } catch (caught) {
      setDeleteError(caught instanceof Error ? caught.message : 'Could not delete the candidate');
    }
  };

  const closeExitPrompt = (): void => {
    if (!deletingCandidate) setExitOpen(false);
  };

  const submitExit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!exitPrompt) return;
    setExitError(null);
    try {
      const result = await deleteCandidateMutation({
        variables: {
          candidateId: exitPrompt.candidate.id,
          keepEmployees: true,
          employeeExit: {
            type: exitDraft.type,
            reason: exitDraft.reason.trim(),
            lastWorkingDay: exitDraft.lastWorkingDay,
          },
        },
      });
      setExitOpen(false);
      if (result.data) await finishDelete(exitPrompt.candidate, result.data.deleteCandidate);
    } catch (caught) {
      setExitError(caught instanceof Error ? caught.message : 'Could not make them inactive');
    }
  };
  const openCandidate = (candidate: CandidateRecord): void => openCandidateById(candidate.id);

  const startCreate = (): void => {
    setSelectedId(null);
    setDeletedNotice(null);
    setDeleteError(null);
    create.start();
  };

  const draftFor = (
    application: ApplicationRecord,
  ): { stage: ApplicationStage; outcome: ApplicationOutcome; rating: string } =>
    applicationDrafts[application.id] ?? {
      stage: application.stage,
      outcome: application.outcome,
      rating: application.manualRating === null ? '' : String(application.manualRating),
    };

  const saveApplication = async (application: ApplicationRecord): Promise<void> => {
    const draft = draftFor(application);
    await updateApplication({
      variables: {
        input: {
          applicationId: application.id,
          stage: draft.stage,
          outcome: draft.outcome,
          manualRating: draft.rating === '' ? null : Number(draft.rating),
        },
      },
    });
    if (detail) {
      await loadDetail({ variables: { id: detail.id } });
    }
  };

  // The status dropdown saves on its own, so HR can move someone along without
  // hunting for a Save button. Outcome and rating keep their own Save below.
  const changeStage = async (
    application: ApplicationRecord,
    stage: ApplicationStage,
  ): Promise<void> => {
    setStatusSavingId(application.id);
    setStatusError(null);
    setApplicationDrafts((current) => ({
      ...current,
      [application.id]: { ...draftFor(application), stage },
    }));
    try {
      await updateApplication({ variables: { input: { applicationId: application.id, stage } } });
      if (detail) {
        await loadDetail({ variables: { id: detail.id } });
      }
      await refetch();
    } catch (caught) {
      setStatusError({
        id: application.id,
        message: caught instanceof Error ? caught.message : 'Could not change the status',
      });
    } finally {
      setStatusSavingId(null);
    }
  };

  return (
    <section className="list-with-panel">
      <section className="hiring-content" aria-labelledby="candidates-title">
        <header className="page-header">
          <div>
            <h1 className="page-title" id="candidates-title">
              Candidates
            </h1>
            <p className="page-subtitle">
              The shared pool — one record per person, however many roles they apply to.
            </p>
          </div>
          <div className="page-actions">
            <Tooltip label="Refresh candidates">
              <button
                aria-label="Refresh candidates"
                className="icon-button"
                onClick={() => void refetch()}
                type="button"
              >
                <IconRefresh
                  aria-hidden="true"
                  size={theme.icon.size.md}
                  stroke={theme.icon.stroke.md}
                />
              </button>
            </Tooltip>
            <button className="button button-primary" onClick={startCreate} type="button">
              <IconPlus
                aria-hidden="true"
                size={theme.icon.size.md}
                stroke={theme.icon.stroke.md}
              />
              Add candidate
            </button>
          </div>
        </header>

        {deletedNotice ? (
          <p className="form-success" role="status">
            {deletedNotice}
          </p>
        ) : null}

        {contractsToSend.length > 0 ? (
          <section aria-labelledby="contracts-to-send-title" className="contracts-to-send">
            <h2 className="contracts-to-send-title" id="contracts-to-send-title">
              <IconFileText
                aria-hidden="true"
                size={theme.icon.size.md}
                stroke={theme.icon.stroke.md}
              />
              {contractsToSend.length === 1
                ? '1 contract to review and send'
                : `${contractsToSend.length} contracts to review and send`}
            </h2>
            <ul className="contracts-to-send-list">
              {contractsToSend.map((item) => (
                <li className="contracts-to-send-item" key={item.offerId}>
                  <button
                    className="link-button"
                    type="button"
                    onClick={() => openCandidateById(item.candidateId)}
                  >
                    {item.candidateName}
                  </button>
                  <span className="contracts-to-send-meta">
                    {item.jobTitle} at {item.employerName} · send to {item.personalEmail}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="table-shell" aria-label="Candidates">
          <ViewBar
            columns={toViewColumns(columns)}
            count={candidates.length}
            filters={[]}
            view={view}
            viewLabel="All candidates"
          />
          <DataTable
            columns={columns}
            emptyState={
              error ? (
                <EmptyState
                  icon={IconAlertTriangle}
                  title="Could not load candidates"
                  description="Is the API running, and are you still signed in?"
                />
              ) : candidates.length === 0 ? (
                <EmptyState
                  icon={IconUsers}
                  title="No candidates yet"
                  description="Applications land here the moment someone submits an application form — or add a candidate by hand."
                  action={
                    <button className="button button-primary" onClick={startCreate} type="button">
                      <IconPlus
                        aria-hidden="true"
                        size={theme.icon.size.md}
                        stroke={theme.icon.stroke.md}
                      />
                      Add candidate
                    </button>
                  }
                />
              ) : (
                <EmptyState
                  icon={IconFilterOff}
                  title="No candidates here"
                  description="Nothing matches the current view."
                />
              )
            }
            getRowKey={(candidate) => candidate.id}
            hiddenColumns={view.hiddenColumns}
            loading={loading && !error}
            onHideColumn={view.hideColumn}
            onRowClick={openCandidate}
            onSort={view.setSort}
            rows={error ? [] : candidates}
            selectedRowKey={selectedId}
            sorts={view.sorts}
            tableClassName="data-table candidates-table"
          />
        </section>
      </section>

      <SidePanel
        isOpen={create.draft !== null || selectedId !== null}
        onClose={() => {
          if (create.draft !== null) {
            create.discard();
            return;
          }
          setSelectedId(null);
        }}
        title={create.draft !== null ? 'New candidate' : 'Candidate'}
      >
        {create.draft !== null ? (
          <div>
            <FieldGroup title="Person">
              <FieldRow
                alwaysEditing
                autoComplete="name"
                label="Full name"
                name="candidate-full-name"
                onChange={(value) => create.patchDraft({ fullName: value })}
                required
                type="text"
                value={create.draft.fullName}
              />
              <FieldRow
                alwaysEditing
                autoComplete="email"
                label="Email"
                name="candidate-email"
                onChange={(value) => create.patchDraft({ email: value })}
                required
                spellCheck={false}
                type="email"
                value={create.draft.email}
              />
              <FieldRow
                alwaysEditing
                inputMode="tel"
                label="Phone"
                name="candidate-phone"
                onChange={(value) => create.patchDraft({ phone: value })}
                type="tel"
                value={create.draft.phone}
              />
            </FieldGroup>
            <FieldGroup title="Links">
              <FieldRow
                alwaysEditing
                autoComplete="off"
                label="LinkedIn"
                name="candidate-linkedin"
                onChange={(value) => create.patchDraft({ linkedin: value })}
                spellCheck={false}
                type="text"
                value={create.draft.linkedin}
              />
              <FieldRow
                alwaysEditing
                autoComplete="off"
                label="Portfolio"
                name="candidate-portfolio"
                onChange={(value) => create.patchDraft({ portfolio: value })}
                spellCheck={false}
                type="text"
                value={create.draft.portfolio}
              />
            </FieldGroup>
            {create.error ? (
              <p className="auth-error record-panel-error" role="alert">
                {create.error}
              </p>
            ) : null}
            <div className="record-panel-actions">
              <button
                className="button button-primary"
                disabled={create.isSaving}
                onClick={() => void create.commit()}
                type="button"
              >
                {create.isSaving ? 'Saving…' : 'Add candidate'}
              </button>
              <button className="button button-secondary" onClick={create.discard} type="button">
                Cancel
              </button>
            </div>
          </div>
        ) : detailLoading && detail === null ? (
          <p className="page-subtitle">Loading candidate…</p>
        ) : detail ? (
          <section>
            <div className="panel-title-row">
              <div>
                <div className="panel-kicker">
                  {detail.source === 'manual' ? 'Added by hand' : 'Application form'}
                </div>
                <h2 className="panel-title">{detail.fullName}</h2>
              </div>
            </div>
            <div className="record-list">
              <div className="record-item">
                <div>
                  <div className="employee-primary">{detail.email}</div>
                  <div className="employee-secondary">
                    {[detail.phone, detail.linkedin, detail.portfolio]
                      .filter(Boolean)
                      .join(' · ') || 'No contact links yet'}
                  </div>
                </div>
              </div>
            </div>

            <div className="table-density">
              {detail.applications.length} application
              {detail.applications.length === 1 ? '' : 's'}
            </div>
            <div className="record-list">
              {detail.applications.map((application) => {
                const draft = draftFor(application);
                // Errors surface on the form itself (it catches what this throws).
                const submitOffer = async (values: OfferFormValues): Promise<void> => {
                  await createOffer({
                    variables: { input: { applicationId: application.id, ...values } },
                  });
                  setOfferFormFor(null);
                  await refetchOffers();
                };

                const onOfferAction = async (
                  action: 'send' | 'accept' | 'withdraw' | 'decline',
                  offer: OfferRecord,
                ): Promise<void> => {
                  if (action === 'withdraw') {
                    const confirmed = await confirm({
                      title: 'Withdraw this offer?',
                      body:
                        offer.status === 'draft'
                          ? 'Their portal link stops working. Delete the Gmail draft too if it is still there.'
                          : 'Their portal link stops working and their onboarding closes.',
                      confirmLabel: 'Withdraw',
                      tone: 'danger',
                    });
                    if (!confirmed) return;
                  }
                  if (action === 'decline') {
                    const confirmed = await confirm({
                      title: 'Record this decline?',
                      body: 'The offer will be marked as declined by the candidate.',
                      confirmLabel: 'Record decline',
                      tone: 'danger',
                    });
                    if (!confirmed) return;
                  }
                  if (action === 'send') {
                    const confirmed = await confirm({
                      title: 'Mark this offer as sent?',
                      body: 'Only continue after you have opened and sent the Gmail draft. It already carries their portal link. The HRMS will update the status; it will not send the email for you.',
                      confirmLabel: 'Mark sent',
                    });
                    if (!confirmed) return;
                  }
                  setOfferError(null);
                  try {
                    if (action === 'send') {
                      await sendOffer({ variables: { input: { offerId: offer.id } } });
                    } else if (action === 'withdraw') {
                      await withdrawOffer({ variables: { input: { offerId: offer.id } } });
                    } else if (action === 'decline') {
                      await declineOffer({ variables: { input: { offerId: offer.id } } });
                    } else {
                      await acceptOffer({ variables: { input: { offerId: offer.id } } });
                      if (detail) {
                        await loadDetail({ variables: { id: detail.id } });
                      }
                    }
                    await Promise.all([refetchOffers(), refetchContracts()]);
                  } catch (caught) {
                    setOfferError(
                      caught instanceof Error ? caught.message : 'Could not update the offer',
                    );
                  }
                };

                // One offer: its status, figures and actions, then its onboarding.
                const offerRow = (offer: OfferRecord) => (
                  <div className="record-inline-actions" key={offer.id}>
                    <StatusChip
                      color={
                        offer.status === 'accepted'
                          ? 'green'
                          : offer.status === 'sent'
                            ? 'blue'
                            : offer.status === 'declined'
                              ? 'red'
                              : 'gray'
                      }
                      label={offer.status === 'draft' ? 'Offer draft' : `Offer ${offer.status}`}
                    />
                    <span className="employee-secondary">
                      {formatMoney(offer.baseSalary, offer.salaryCurrency)} a month · starts{' '}
                      {formatDate(offer.startDate)}
                    </span>
                    {offer.status === 'draft' ? (
                      <>
                        <button
                          className="button button-secondary"
                          onClick={() => void onOfferAction('send', offer)}
                          type="button"
                        >
                          Mark sent
                        </button>
                        <button
                          className="button button-secondary"
                          onClick={() => void onOfferAction('withdraw', offer)}
                          type="button"
                        >
                          Withdraw
                        </button>
                      </>
                    ) : null}
                    {offer.status === 'sent' ? (
                      <>
                        <button
                          className="button button-primary"
                          disabled={acceptingOffer}
                          onClick={() => void onOfferAction('accept', offer)}
                          type="button"
                        >
                          Record acceptance & hire
                        </button>
                        <button
                          className="button button-secondary"
                          onClick={() => void onOfferAction('withdraw', offer)}
                          type="button"
                        >
                          Withdraw
                        </button>
                        <button
                          className="button button-secondary"
                          onClick={() => void onOfferAction('decline', offer)}
                          type="button"
                        >
                          Record decline
                        </button>
                      </>
                    ) : null}
                    {offer.hiredEmployeeId ? (
                      <span className="employee-secondary">Employee created</span>
                    ) : null}
                    <PreHireOnboardingPanel offerId={offer.id} />
                  </div>
                );
                // Withdrawn and declined offers are history. Next to a live
                // offer they fold away under "Earlier offers"; with no live
                // offer the latest stays in view, so HR sees how it ended.
                const applicationOffers = offers.filter(
                  (offer) => offer.applicationId === application.id,
                );
                const liveOffers = applicationOffers.filter((offer) => !isPastOffer(offer));
                const pastOffers = applicationOffers.filter(isPastOffer);
                const shownOffers = liveOffers.length > 0 ? liveOffers : pastOffers.slice(0, 1);
                const foldedOffers = liveOffers.length > 0 ? pastOffers : pastOffers.slice(1);

                return (
                  <div className="record-item" key={application.id}>
                    <div>
                      <div className="record-inline-actions">
                        <span className="employee-primary">{application.jobPostingTitle}</span>
                        <StatusChip
                          color={stageColors[draft.stage]}
                          label={stageLabels[draft.stage]}
                        />
                        <StatusChip
                          color={outcomeColors[draft.outcome]}
                          label={outcomeLabels[draft.outcome]}
                        />
                        {application.hasResume ? (
                          <span className="employee-secondary">
                            {['CV attached', cvParseLabel(application.cvParse)]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        ) : null}
                      </div>
                      <div className="employee-secondary">
                        {[
                          application.currentTitle,
                          application.yearsExperience !== null
                            ? `${application.yearsExperience} yrs`
                            : null,
                          application.location,
                          application.expectedSalary !== null
                            ? `Expects ${application.salaryCurrency ?? ''} ${application.expectedSalary}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'No profile details'}
                      </div>
                      {application.coverNote ? (
                        <div className="leave-trail-note">{application.coverNote}</div>
                      ) : null}
                      <div className="field-group">
                        <div className="field">
                          <label htmlFor={`status-${application.id}`}>Status</label>
                          <select
                            id={`status-${application.id}`}
                            name={`status-${application.id}`}
                            disabled={statusSavingId === application.id}
                            value={draft.stage}
                            onChange={(event) =>
                              void changeStage(
                                application,
                                event.target.value as ApplicationStage,
                              )
                            }
                          >
                            {APPLICATION_STAGES.map((stage) => (
                              <option key={stage} value={stage}>
                                {stageLabels[stage]}
                              </option>
                            ))}
                          </select>
                          {statusSavingId === application.id ? (
                            <span className="employee-secondary">Saving…</span>
                          ) : null}
                        </div>
                      </div>
                      {statusError?.id === application.id ? (
                        <p className="auth-error record-panel-error" role="alert">
                          {statusError.message}
                        </p>
                      ) : null}
                      <div className="field-group">
                        <div className="field">
                          <label htmlFor={`outcome-${application.id}`}>Outcome</label>
                          <select
                            id={`outcome-${application.id}`}
                            name={`outcome-${application.id}`}
                            value={draft.outcome}
                            onChange={(event) =>
                              setApplicationDrafts((current) => ({
                                ...current,
                                [application.id]: {
                                  ...draft,
                                  outcome: event.target.value as ApplicationOutcome,
                                },
                              }))
                            }
                          >
                            {APPLICATION_OUTCOMES.map((outcome) => (
                              <option key={outcome} value={outcome}>
                                {outcomeLabels[outcome]}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="field">
                          <label htmlFor={`rating-${application.id}`}>Manual rating</label>
                          <input
                            id={`rating-${application.id}`}
                            inputMode="numeric"
                            max={5}
                            min={1}
                            name={`rating-${application.id}`}
                            type="number"
                            value={draft.rating}
                            onChange={(event) =>
                              setApplicationDrafts((current) => ({
                                ...current,
                                [application.id]: { ...draft, rating: event.target.value },
                              }))
                            }
                          />
                        </div>
                      </div>
                      <button
                        className="button button-secondary"
                        onClick={() => void saveApplication(application)}
                        type="button"
                      >
                        Save
                      </button>

                      {shownOffers.map(offerRow)}
                      {foldedOffers.length > 0 ? (
                        <details className="offer-history">
                          <summary>
                            <IconChevronRight
                              aria-hidden="true"
                              className="offer-history-chevron"
                              size={theme.icon.size.sm}
                              stroke={theme.icon.stroke.sm}
                            />
                            Earlier offers
                            <span className="employee-secondary">{foldedOffers.length}</span>
                          </summary>
                          <div className="offer-history-list">{foldedOffers.map(offerRow)}</div>
                        </details>
                      ) : null}

                      {offerError ? (
                        <p className="auth-error" role="alert">
                          {offerError}
                        </p>
                      ) : null}

                      {offers.some(
                        (offer) =>
                          offer.applicationId === application.id &&
                          (offer.status === 'draft' ||
                            offer.status === 'sent' ||
                            offer.status === 'accepted'),
                      ) ? null : offerFormFor === application.id ? (
                        <OfferForm
                          currency={application.offerCurrency}
                          idPrefix={application.id}
                          submitting={creatingOffer}
                          onCancel={() => setOfferFormFor(null)}
                          onSubmit={submitOffer}
                        />
                      ) : (
                        <button
                          className="button button-secondary"
                          onClick={() => {
                            setOfferFormFor(application.id);
                            setOfferError(null);
                          }}
                          type="button"
                        >
                          New offer
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {detail.applications.length === 0 ? (
                <p className="table-empty">No applications yet.</p>
              ) : null}
            </div>
            {canDeleteCandidates ? (
              <div className="record-panel-actions">
                <button
                  className="button button-danger"
                  disabled={deletingCandidate || checkingDeletion}
                  onClick={() => void deleteCandidate(detail)}
                  type="button"
                >
                  {checkingDeletion ? 'Checking…' : deletingCandidate ? 'Deleting…' : 'Delete candidate'}
                </button>
              </div>
            ) : null}
            {deleteError ? (
              <p className="auth-error record-panel-error" role="alert">
                {deleteError}
              </p>
            ) : null}
          </section>
        ) : null}
      </SidePanel>

      <Modal
        isOpen={exitOpen}
        onClose={closeExitPrompt}
        title={exitPrompt ? `${exitPrompt.candidate.fullName} is an employee now` : 'Employee now'}
        width="md"
      >
        {exitPrompt ? (
          <>
            <p className="page-subtitle">
              Their employee record ({exitPrompt.employees.map((hire) => hire.employeeNumber).join(', ')})
              can’t be deleted. Deleting the candidate makes them inactive instead: they can no
              longer sign in, and their employee records and signed contract are kept. Their
              applications, offers, interviews and documents are deleted.
            </p>
            {exitError ? (
              <p className="auth-error" role="alert">
                {exitError}
              </p>
            ) : null}
            <form className="config-form" onSubmit={(event) => void submitExit(event)}>
              <EmployeeExitFields idPrefix="candidate-exit" value={exitDraft} onChange={setExitDraft} />
              <div className="page-actions">
                <button
                  className="button button-secondary"
                  disabled={deletingCandidate}
                  onClick={closeExitPrompt}
                  type="button"
                >
                  Cancel
                </button>
                <button className="button button-danger" disabled={deletingCandidate} type="submit">
                  {deletingCandidate ? 'Saving…' : 'Make inactive and delete'}
                </button>
              </div>
            </form>
          </>
        ) : null}
      </Modal>
    </section>
  );
};
