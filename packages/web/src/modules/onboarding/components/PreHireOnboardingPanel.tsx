import { useMutation } from '@apollo/client';
import { formatDate, formatDateTime, type OnboardingAutomationStep } from '@hrms/shared';
import type { MainColorName } from '@hrms/ui';
import {
  IconCopy,
  IconExternalLink,
  IconPlayerPlay,
  IconPower,
  IconRefresh,
  IconUserCheck,
} from '@tabler/icons-react';
import { useEffect, useState } from 'react';

import { useQuery } from '../../../app/apollo-hooks';
import { StatusChip } from '../../../components/chip/StatusChip';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import { useTheme } from '../../../providers/theme/useTheme';
import {
  ACTIVATE_PRE_HIRE_MUTATION,
  DEACTIVATE_PRE_HIRE_MUTATION,
  ONBOARDING_FOR_OFFER_QUERY,
  EXTEND_PRE_HIRE_OFFER_MUTATION,
  RUN_ONBOARDING_STEP_MUTATION,
  SET_ONBOARDING_DOCUMENT_MUTATION,
  SET_ONBOARDING_EMPLOYEE_NUMBER_MUTATION,
} from '../graphql/onboarding.operations';
import {
  basisLabels,
  errorMessage,
  offerExpired,
  stepLabels,
  type PreHireOnboarding,
} from '../onboarding.shared';

type Run = {
  readonly id: string;
  readonly step: OnboardingAutomationStep;
  readonly status: 'queued' | 'delivered' | 'succeeded' | 'failed';
  readonly documentUrl: string | null;
  readonly message: string | null;
  readonly createdAt: string;
};

type HrCase = PreHireOnboarding & {
  readonly offerId: string;
  readonly personalEmail: string;
  readonly employeeId: string | null;
  readonly employeeNumber: string | null;
  readonly firstSignedInAt: string | null;
  readonly inviteExpiresAt: string;
  readonly inviteExpired: boolean;
  readonly responseName: string | null;
  readonly hireIssue: string | null;
  readonly contractSignedName: string | null;
  readonly deactivationReason: string | null;
  readonly salaryLetterUrl: string | null;
  readonly inviteUrl: string | null;
  readonly automationReady: boolean;
  readonly runs: readonly Run[];
};

type DocumentKind = 'offerLetter' | 'contract' | 'nda' | 'salaryLetter';

const POLL_MS = 4000;

const statusChip: Record<HrCase['status'], { readonly label: string; readonly color: MainColorName }> = {
  invited: { label: 'Offer out', color: 'blue' },
  accepted: { label: 'Onboarding', color: 'orange' },
  declined: { label: 'Declined', color: 'red' },
  active: { label: 'Active employee', color: 'green' },
  deactivated: { label: 'Closed', color: 'gray' },
};

const runColor: Record<Run['status'], MainColorName> = {
  queued: 'gray',
  delivered: 'blue',
  succeeded: 'green',
  failed: 'red',
};

const runLabel: Record<Run['status'], string> = {
  queued: 'Starting',
  delivered: 'Running',
  succeeded: 'Done',
  failed: 'Failed',
};

const documentLabels: Record<DocumentKind, string> = {
  offerLetter: 'Offer letter',
  contract: 'Contract',
  nda: 'NDA',
  salaryLetter: 'Salary account letter',
};

const documentUrl = (onboarding: HrCase, kind: DocumentKind): string | null =>
  kind === 'offerLetter'
    ? onboarding.offerLetterUrl
    : kind === 'contract'
      ? onboarding.contractUrl
      : kind === 'nda'
        ? onboarding.ndaUrl
        : onboarding.salaryLetterUrl;

/**
 * HR's view of one hire's pre-hire onboarding, under their offer on the hiring
 * board: the checklist the candidate works through in their portal, the
 * documents, the n8n steps, and the switch to make them a full employee.
 */
export const PreHireOnboardingPanel = ({ offerId }: { readonly offerId: string }) => {
  const { theme } = useTheme();
  const confirm = useConfirm();
  const { data, loading, refetch, startPolling, stopPolling } = useQuery<{
    readonly onboardingForOffer: HrCase | null;
  }>(ONBOARDING_FOR_OFFER_QUERY, { variables: { offerId } });
  const [runStep, { loading: running }] = useMutation(RUN_ONBOARDING_STEP_MUTATION);
  const [setDocument, { loading: savingDocument }] = useMutation(SET_ONBOARDING_DOCUMENT_MUTATION);
  const [extendOffer, { loading: extending }] = useMutation(EXTEND_PRE_HIRE_OFFER_MUTATION);
  const [setEmployeeNumber, { loading: savingNumber }] = useMutation(SET_ONBOARDING_EMPLOYEE_NUMBER_MUTATION);
  const [employeeNumberDraft, setEmployeeNumberDraft] = useState<string | null>(null);
  const [activate, { loading: activating }] = useMutation(ACTIVATE_PRE_HIRE_MUTATION);
  const [deactivate] = useMutation(DEACTIVATE_PRE_HIRE_MUTATION);
  const [drafts, setDrafts] = useState<Partial<Record<DocumentKind, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const onboarding = data?.onboardingForOffer ?? null;
  const runInFlight = onboarding?.runs.some((run) => run.status === 'queued' || run.status === 'delivered') ?? false;
  // Poll while something is moving on its own: the case being opened right
  // after the offer went out, a workflow step, or the candidate mid-way.
  const live =
    !loading &&
    (onboarding === null ||
      runInFlight ||
      onboarding.status === 'invited' ||
      onboarding.status === 'accepted');

  useEffect(() => {
    if (live) {
      startPolling(POLL_MS);
      return () => stopPolling();
    }
    stopPolling();
    return undefined;
  }, [live, startPolling, stopPolling]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // `work` returns false when the person backed out of a confirm dialog.
  const act = async (work: () => Promise<unknown>, success: string, fallback: string): Promise<void> => {
    setError(null);
    try {
      const outcome = await work();
      await refetch();
      if (outcome !== false) setNotice(success);
    } catch (cause) {
      setError(errorMessage(cause, fallback));
    }
  };

  if (loading) return null;
  if (onboarding === null) {
    return (
      <div className="prehire-panel">
        <p className="employee-secondary" role="status">
          Opening the candidate’s onboarding portal…
        </p>
      </div>
    );
  }

  const closed = onboarding.status === 'declined' || onboarding.status === 'deactivated';
  const readyToActivate =
    onboarding.status === 'accepted' &&
    onboarding.employeeId !== null &&
    onboarding.formSubmittedAt !== null &&
    onboarding.contractSignedAt !== null;

  const copyInvite = async (url: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Invite link copied.');
    } catch {
      setError('Could not copy — select the link and copy it by hand.');
    }
  };

  const expired = offerExpired(onboarding);
  const placeholderNumber = onboarding.employeeNumber !== null && /^EMP-/i.test(onboarding.employeeNumber);
  const checklist: readonly { readonly label: string; readonly done: boolean; readonly detail: string }[] = [
    {
      label: 'Offer',
      done: onboarding.status !== 'invited',
      detail: `${basisLabels[onboarding.employmentBasis]}${
        onboarding.partTimeStartDate
          ? ` (${formatDate(onboarding.partTimeStartDate)}–${formatDate(onboarding.partTimeEndDate ?? onboarding.partTimeStartDate)})`
          : ''
      } · ${expired ? 'expired' : 'valid until'} ${formatDateTime(onboarding.offerValidUntil)}`,
    },
    {
      label: 'Portal invite',
      done: onboarding.firstSignedInAt !== null,
      detail: onboarding.firstSignedInAt
        ? `Set up their login ${formatDateTime(onboarding.firstSignedInAt)}`
        : onboarding.inviteExpired
          ? 'Invite expired unused'
          : `Not opened yet · expires ${formatDate(onboarding.inviteExpiresAt)}`,
    },
    {
      label: 'Offer accepted',
      done: onboarding.status === 'accepted' || onboarding.status === 'active',
      detail: onboarding.respondedAt
        ? `${onboarding.status === 'declined' ? 'Declined' : 'Accepted'} ${formatDateTime(onboarding.respondedAt)}${
            onboarding.responseName ? ` · signed “${onboarding.responseName}”` : ''
          }`
        : 'Waiting for their answer',
    },
    {
      label: 'Employee record',
      done: onboarding.employeeId !== null,
      detail: onboarding.employeeId
        ? `Employee ID ${onboarding.employeeNumber ?? '—'}${placeholderNumber ? ' (placeholder — set the real one below)' : ''}`
        : 'Created when they accept',
    },
    {
      label: 'Onboarding form',
      done: onboarding.formSubmittedAt !== null,
      detail: onboarding.formSubmittedAt ? `Submitted ${formatDateTime(onboarding.formSubmittedAt)}` : 'Not sent yet',
    },
    {
      label: 'Contract & NDA',
      done: onboarding.contractSignedAt !== null,
      detail: onboarding.contractSignedAt
        ? `Signed ${formatDateTime(onboarding.contractSignedAt)} · “${onboarding.contractSignedName ?? ''}”`
        : onboarding.contractUrl
          ? 'Ready in their portal, not signed yet'
          : 'Add or generate the contract',
    },
  ];

  return (
    <div className="prehire-panel">
      <div className="prehire-panel-head">
        <span className="employee-primary">Pre-hire onboarding</span>
        <StatusChip color={statusChip[onboarding.status].color} label={statusChip[onboarding.status].label} />
        <span className="employee-secondary">{onboarding.personalEmail}</span>
        <button
          aria-label="Refresh onboarding"
          className="button button-secondary prehire-icon-button"
          type="button"
          onClick={() => void refetch()}
        >
          <IconRefresh aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
        </button>
      </div>

      {error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="form-success" role="status">
          {notice}
        </p>
      ) : null}
      {onboarding.hireIssue ? (
        <p className="auth-error" role="alert">
          They accepted, but the hire could not be completed automatically: {onboarding.hireIssue} Fix
          that, then use “Record acceptance & hire” on the offer.
        </p>
      ) : null}
      {onboarding.deactivationReason ? (
        <p className="employee-secondary">Closed: {onboarding.deactivationReason}</p>
      ) : null}

      <ul className="prehire-checklist">
        {checklist.map((item) => (
          <li className={item.done ? 'is-done' : undefined} key={item.label}>
            <span aria-hidden="true" className="prehire-check" />
            <span className="prehire-check-label">{item.label}</span>
            <span className="employee-secondary">{item.detail}</span>
          </li>
        ))}
      </ul>

      {!closed && onboarding.status === 'invited' ? (
        <div className="prehire-panel-row">
          {onboarding.inviteUrl && !onboarding.firstSignedInAt ? (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => void copyInvite(onboarding.inviteUrl as string)}
            >
              <IconCopy aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
              Copy invite link
            </button>
          ) : null}
          <button
            className="button button-secondary"
            disabled={extending}
            type="button"
            onClick={() =>
              void act(
                () => extendOffer({ variables: { offerId } }),
                onboarding.firstSignedInAt
                  ? 'Offer extended.'
                  : 'Offer extended with a new invite link — the old one no longer works.',
                'Could not extend the offer.',
              )
            }
          >
            {expired ? 'Extend expired offer' : 'Extend offer'}
          </button>
        </div>
      ) : null}

      {!closed && onboarding.employeeId ? (
        <div className="field prehire-employee-number">
          <label htmlFor={`employee-number-${offerId}`}>Employee ID (printed on the letters)</label>
          <div className="prehire-document-input">
            <input
              autoComplete="off"
              id={`employee-number-${offerId}`}
              name="employee-number"
              spellCheck={false}
              type="text"
              value={employeeNumberDraft ?? onboarding.employeeNumber ?? ''}
              onChange={(event) => setEmployeeNumberDraft(event.target.value)}
            />
            <button
              className="button button-secondary"
              disabled={
                savingNumber ||
                employeeNumberDraft === null ||
                employeeNumberDraft.trim() === '' ||
                employeeNumberDraft.trim() === onboarding.employeeNumber
              }
              type="button"
              onClick={() =>
                void act(
                  async () => {
                    await setEmployeeNumber({
                      variables: { input: { offerId, employeeNumber: (employeeNumberDraft ?? '').trim() } },
                    });
                    setEmployeeNumberDraft(null);
                  },
                  'Employee ID saved.',
                  'Could not save the Employee ID.',
                )
              }
            >
              Save
            </button>
          </div>
        </div>
      ) : null}

      {!closed ? (
        <div className="prehire-documents-grid">
          {(Object.keys(documentLabels) as DocumentKind[]).map((kind) => {
            const current = documentUrl(onboarding, kind);
            const draft = drafts[kind];
            return (
              <div className="field" key={kind}>
                <label htmlFor={`doc-${kind}-${offerId}`}>{documentLabels[kind]}</label>
                <div className="prehire-document-input">
                  <input
                    autoComplete="off"
                    id={`doc-${kind}-${offerId}`}
                    inputMode="url"
                    name={`doc-${kind}`}
                    placeholder="https://docs.google.com/…"
                    spellCheck={false}
                    type="url"
                    value={draft ?? current ?? ''}
                    onChange={(event) => setDrafts((previous) => ({ ...previous, [kind]: event.target.value }))}
                  />
                  {draft !== undefined && draft !== (current ?? '') ? (
                    <button
                      className="button button-secondary"
                      disabled={savingDocument}
                      type="button"
                      onClick={() =>
                        void act(
                          async () => {
                            await setDocument({ variables: { input: { offerId, kind, url: draft.trim() || null } } });
                            setDrafts((previous) => ({ ...previous, [kind]: undefined }));
                          },
                          `${documentLabels[kind]} saved.`,
                          'Could not save the document link.',
                        )
                      }
                    >
                      Save
                    </button>
                  ) : current ? (
                    <a
                      aria-label={`Open ${documentLabels[kind]}`}
                      className="button button-secondary prehire-icon-button"
                      href={current}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <IconExternalLink aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                    </a>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {!closed ? (
        <div className="prehire-panel-row">
          {(Object.keys(stepLabels) as OnboardingAutomationStep[]).map((step) => (
            <button
              className="button button-secondary"
              disabled={!onboarding.automationReady || running || runInFlight}
              key={step}
              title={onboarding.automationReady ? undefined : 'Connect the workflow in Settings → Automations'}
              type="button"
              onClick={() =>
                void act(
                  () => runStep({ variables: { input: { offerId, step } } }),
                  `${stepLabels[step]} started.`,
                  'Could not start the step.',
                )
              }
            >
              <IconPlayerPlay aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
              {stepLabels[step]}
            </button>
          ))}
        </div>
      ) : null}
      {!onboarding.automationReady && !closed ? (
        <p className="field-hint">
          n8n is not connected, so add documents by link above. Connect it in Settings → Automations.
        </p>
      ) : null}

      {onboarding.runs.length > 0 ? (
        <ul className="prehire-runs" aria-label="Workflow runs">
          {onboarding.runs.map((run) => (
            <li key={run.id}>
              <StatusChip color={runColor[run.status]} label={runLabel[run.status]} />
              <span className="employee-primary">{stepLabels[run.step]}</span>
              <span className="employee-secondary">
                {formatDateTime(run.createdAt)}
                {run.message ? ` · ${run.message}` : ''}
              </span>
              {run.documentUrl ? (
                <a className="link" href={run.documentUrl} rel="noreferrer" target="_blank">
                  Open
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {!closed && onboarding.status !== 'active' ? (
        <div className="prehire-panel-row">
          <button
            className="button button-primary"
            disabled={!readyToActivate || activating}
            title={readyToActivate ? undefined : 'Available once the offer, form and contract are all done'}
            type="button"
            onClick={() =>
              void act(
                async () => {
                  const confirmed = await confirm({
                    title: `Activate ${onboarding.candidateName}?`,
                    body: 'Their login becomes a full employee login: leave, attendance, profile and the rest of the workspace.',
                    confirmLabel: 'Activate',
                  });
                  if (!confirmed) return false;
                  await activate({ variables: { offerId } });
                  return true;
                },
                'Activated.',
                'Could not activate.',
              )
            }
          >
            <IconUserCheck aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
            Activate as employee
          </button>
          <button
            className="button button-secondary"
            type="button"
            onClick={() =>
              void act(
                async () => {
                  const confirmed = await confirm({
                    title: 'Close this onboarding?',
                    body: `${onboarding.candidateName}’s portal login stops working straight away.`,
                    confirmLabel: 'Close onboarding',
                    tone: 'danger',
                  });
                  if (!confirmed) return false;
                  await deactivate({ variables: { input: { offerId, reason: 'Closed by HR' } } });
                  return true;
                },
                'Onboarding closed.',
                'Could not close the onboarding.',
              )
            }
          >
            <IconPower aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
            Close onboarding
          </button>
        </div>
      ) : null}
    </div>
  );
};
