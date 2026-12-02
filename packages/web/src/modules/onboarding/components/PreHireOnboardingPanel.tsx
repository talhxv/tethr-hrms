import { useMutation } from '@apollo/client';
import { formatDate, formatDateTime, type OnboardingAutomationStep } from '@hrms/shared';
import type { MainColorName } from '@hrms/ui';
import {
  IconCopy,
  IconMail,
  IconExternalLink,
  IconFolder,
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
  EMAIL_PRE_HIRE_INVITE_MUTATION,
  ONBOARDING_FOR_OFFER_QUERY,
  EXTEND_PRE_HIRE_OFFER_MUTATION,
  RUN_ONBOARDING_STEP_MUTATION,
  SET_ONBOARDING_DOCUMENT_MUTATION,
  SET_ONBOARDING_SALARIES_MUTATION,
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
  readonly documentsFolderUrl: string | null;
  readonly inviteUrl: string | null;
  readonly automationReady: boolean;
  readonly monthlySalaryUsd: number | null;
  readonly monthlySalaryPkr: number | null;
  readonly inviteEmailAvailable: boolean;
  readonly runs: readonly Run[];
};

// HR only handles the folder link; the documents themselves stay in Drive.
type DocumentKind = 'documentsFolder';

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

const amountDraft = (value: number | null): string => (value === null ? '' : String(value));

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
  const [activate, { loading: activating }] = useMutation(ACTIVATE_PRE_HIRE_MUTATION);
  const [deactivate] = useMutation(DEACTIVATE_PRE_HIRE_MUTATION);
  const [emailInvite, { loading: emailingInvite }] = useMutation(EMAIL_PRE_HIRE_INVITE_MUTATION);
  const [setSalaries, { loading: savingSalaries }] = useMutation(SET_ONBOARDING_SALARIES_MUTATION);
  const [salaryDraft, setSalaryDraft] = useState<{ readonly usd: string; readonly pkr: string } | null>(null);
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
        ? placeholderNumber
          ? 'Made when they accept, from the employer’s ID code in Settings → Automations'
          : `Employee ID ${onboarding.employeeNumber ?? '—'}`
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
          : 'Waiting for “Make contract and salary letter”',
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
          {onboarding.inviteUrl && !onboarding.firstSignedInAt && onboarding.inviteEmailAvailable ? (
            <button
              className="button button-secondary"
              disabled={emailingInvite}
              type="button"
              onClick={() =>
                void act(
                  async () => {
                    const confirmed = await confirm({
                      title: `Email the portal invite to ${onboarding.candidateName}?`,
                      body: `Send it after the offer letter has gone out from Gmail. It goes to ${onboarding.personalEmail}.`,
                      confirmLabel: 'Email invite',
                    });
                    if (!confirmed) return false;
                    await emailInvite({ variables: { offerId } });
                    return true;
                  },
                  `Portal invite emailed to ${onboarding.personalEmail}.`,
                  'Could not email the invite.',
                )
              }
            >
              <IconMail aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
              Email portal invite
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

      {!closed ? (
        <fieldset className="prehire-salaries">
          <legend className="field-label">Monthly salary for the letters</legend>
          <div className="prehire-salary-row">
            <div className="field">
              <label htmlFor={`salary-usd-${offerId}`}>USD</label>
              <input
                autoComplete="off"
                id={`salary-usd-${offerId}`}
                inputMode="decimal"
                min={1}
                name="monthly-salary-usd"
                placeholder="USD"
                type="number"
                value={salaryDraft?.usd ?? amountDraft(onboarding.monthlySalaryUsd)}
                onChange={(event) => {
                  const usd = event.target.value;
                  setSalaryDraft((current) => ({ usd, pkr: current?.pkr ?? amountDraft(onboarding.monthlySalaryPkr) }));
                }}
              />
            </div>
            <div className="field">
              <label htmlFor={`salary-pkr-${offerId}`}>PKR</label>
              <input
                autoComplete="off"
                id={`salary-pkr-${offerId}`}
                inputMode="decimal"
                min={1}
                name="monthly-salary-pkr"
                placeholder="PKR"
                type="number"
                value={salaryDraft?.pkr ?? amountDraft(onboarding.monthlySalaryPkr)}
                onChange={(event) => {
                  const pkr = event.target.value;
                  setSalaryDraft((current) => ({ usd: current?.usd ?? amountDraft(onboarding.monthlySalaryUsd), pkr }));
                }}
              />
            </div>
            <button
              className="button button-secondary"
              disabled={
                savingSalaries ||
                salaryDraft === null ||
                !(Number(salaryDraft.usd) > 0) ||
                !(Number(salaryDraft.pkr) > 0)
              }
              type="button"
              onClick={() =>
                void act(
                  async () => {
                    if (!salaryDraft) return false;
                    await setSalaries({
                      variables: {
                        input: {
                          offerId,
                          monthlySalaryUsd: Number(salaryDraft.usd),
                          monthlySalaryPkr: Number(salaryDraft.pkr),
                        },
                      },
                    });
                    setSalaryDraft(null);
                    return true;
                  },
                  'Salaries saved.',
                  'Could not save the salaries.',
                )
              }
            >
              Save
            </button>
          </div>
          <p className="field-hint">
            USD and PKR. The workflow’s letters and salary calculation use both.
          </p>
        </fieldset>
      ) : null}

      {!closed ? (
        <section className="prehire-documents" aria-labelledby={`documents-title-${offerId}`}>
          <div className="prehire-documents-head">
            <span className="field-label" id={`documents-title-${offerId}`}>
              Documents
            </span>
            <span className="field-hint">
              The onboarding workflow makes each document from the standard templates and files it in
              their Google Drive folder.
            </span>
          </div>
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
          <div className="prehire-folder">
            <div className="prehire-folder-row">
              <IconFolder aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
              <div className="prehire-folder-text">
                <span className="prehire-document-name">Google Drive folder</span>
                <span className="employee-secondary">
                  {onboarding.documentsFolderUrl
                    ? `${onboarding.candidateName}’s records in one place: offer letter, contract and salary account letter, as each step makes them.`
                    : 'Created by “Draft offer letter”. It will hold their offer letter, contract and salary account letter.'}
                </span>
              </div>
              {onboarding.documentsFolderUrl ? (
                <a
                  className="button button-secondary"
                  href={onboarding.documentsFolderUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  Open folder
                  <IconExternalLink aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                </a>
              ) : null}
            </div>
            {drafts.documentsFolder === undefined ? (
              <button
                className="link-button prehire-document-manual"
                type="button"
                onClick={() =>
                  setDrafts((previous) => ({ ...previous, documentsFolder: onboarding.documentsFolderUrl ?? '' }))
                }
              >
                {onboarding.documentsFolderUrl ? 'Change folder link' : 'Add folder link by hand'}
              </button>
            ) : (
              <div className="prehire-document-input">
                <label className="sr-only" htmlFor={`doc-folder-${offerId}`}>
                  Google Drive folder link
                </label>
                <input
                  autoComplete="off"
                  id={`doc-folder-${offerId}`}
                  inputMode="url"
                  name="doc-folder"
                  placeholder="https://drive.google.com/drive/folders/…"
                  spellCheck={false}
                  type="url"
                  value={drafts.documentsFolder}
                  onChange={(event) => setDrafts((previous) => ({ ...previous, documentsFolder: event.target.value }))}
                />
                <button
                  className="button button-secondary"
                  disabled={savingDocument || drafts.documentsFolder === (onboarding.documentsFolderUrl ?? '')}
                  type="button"
                  onClick={() =>
                    void act(
                      async () => {
                        const url = (drafts.documentsFolder ?? '').trim() || null;
                        await setDocument({ variables: { input: { offerId, kind: 'documentsFolder', url } } });
                        setDrafts((previous) => ({ ...previous, documentsFolder: undefined }));
                      },
                      'Folder link saved.',
                      'Could not save the folder link.',
                    )
                  }
                >
                  Save
                </button>
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => setDrafts((previous) => ({ ...previous, documentsFolder: undefined }))}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
          {!onboarding.automationReady ? (
            <p className="field-hint">
              The workflow is not connected, so make the documents by hand and add their folder link above.
              Connect it in Settings → Automations.
            </p>
          ) : (
            <p className="field-hint">
              The offer letter email is saved as a Gmail draft in the HR account: review it and send it
              from there. Progress also shows in hr-alerts on Slack.
            </p>
          )}
        </section>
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
