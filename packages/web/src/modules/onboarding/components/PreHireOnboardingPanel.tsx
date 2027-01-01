import { useMutation } from '@apollo/client';
import { formatMoney, type OnboardingAutomationStep } from '@hrms/shared';
import type { MainColorName } from '@hrms/ui';
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconCopy,
  IconExternalLink,
  IconFolder,
  IconLoader2,
  IconMail,
  IconPencil,
  IconPlayerPlay,
  IconRefresh,
  IconSend,
  IconUserCheck,
  IconX,
  type TablerIcon,
} from '@tabler/icons-react';
import { useEffect, useState, type ReactNode } from 'react';

import { useQuery } from '../../../app/apollo-hooks';
import { StatusChip } from '../../../components/chip/StatusChip';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import { useTheme } from '../../../providers/theme/useTheme';
import {
  ACTIVATE_PRE_HIRE_MUTATION,
  DEACTIVATE_PRE_HIRE_MUTATION,
  EMAIL_PRE_HIRE_INVITE_MUTATION,
  EXTEND_PRE_HIRE_OFFER_MUTATION,
  MARK_ONBOARDING_CONTRACT_SENT_MUTATION,
  ONBOARDING_FOR_OFFER_QUERY,
  RUN_ONBOARDING_STEP_MUTATION,
  SET_ONBOARDING_DOCUMENT_MUTATION,
  SET_ONBOARDING_SALARIES_MUTATION,
} from '../graphql/onboarding.operations';
import {
  basisLabels,
  errorMessage,
  offerExpired,
  type PreHireOnboarding,
} from '../onboarding.shared';

type RunStatus = 'queued' | 'delivered' | 'succeeded' | 'failed';

type Run = {
  readonly id: string;
  readonly step: OnboardingAutomationStep;
  readonly status: RunStatus;
  readonly documentUrl: string | null;
  readonly message: string | null;
  readonly createdAt: string;
};

type HrCase = PreHireOnboarding & {
  readonly offerId: string;
  readonly offerStatus: 'draft' | 'sent' | 'accepted' | 'declined' | 'withdrawn';
  // Null when the offer never went out: a draft, or one withdrawn as a draft.
  readonly offerSentAt: string | null;
  readonly offerDraftUrl: string | null;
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
  readonly inviteEmailAvailable: boolean;
  readonly runs: readonly Run[];
};

const POLL_MS = 4000;
const GMAIL_DRAFTS_URL = 'https://mail.google.com/mail/u/0/#drafts';

// A new Gmail message to the hire, for HR to attach the contract to.
const contractEmailUrl = (to: string, employerName: string): string =>
  `https://mail.google.com/mail/u/0/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(
    `Your employment contract with ${employerName}`,
  )}`;

const caseChip: Record<
  HrCase['status'],
  { readonly label: string; readonly color: MainColorName }
> = {
  offerDraft: { label: 'Offer draft', color: 'gray' },
  invited: { label: 'Offer out', color: 'blue' },
  accepted: { label: 'In progress', color: 'orange' },
  declined: { label: 'Declined', color: 'red' },
  active: { label: 'Employee', color: 'green' },
  deactivated: { label: 'Closed', color: 'gray' },
};

const STEP_TITLES: Record<OnboardingAutomationStep, string> = {
  offer: 'Offer letter',
  contract: 'Contract and salary letter',
};

const RUN_TEXT: Record<RunStatus, string> = {
  queued: 'Starting',
  delivered: 'Working on it',
  succeeded: 'Done',
  failed: 'Failed',
};

const inFlight = (run: Run): boolean => run.status === 'queued' || run.status === 'delivered';

// "2 Dec" and "2 Dec, 6:26 pm": short enough to sit under a step.
const shortDate = (value: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(value));
const shortDateTime = (value: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(value));

const firstName = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? fullName;

type StageState = 'done' | 'current' | 'upcoming' | 'stopped';

type Stage = { readonly label: string; readonly state: StageState; readonly note: string | null };

type DocumentState = {
  readonly text: string;
  readonly tone: 'done' | 'busy' | 'waiting' | 'problem';
};

type NextStep = {
  readonly tone: 'action' | 'waiting' | 'busy' | 'done' | 'problem';
  readonly title: string;
  readonly body: ReactNode;
  readonly actions?: ReactNode;
};

const NEXT_ICON: Record<NextStep['tone'], TablerIcon> = {
  action: IconPlayerPlay,
  waiting: IconClock,
  busy: IconLoader2,
  done: IconCheck,
  problem: IconAlertTriangle,
};

/**
 * HR's view of one hire's onboarding, under their offer on the hiring board.
 * Read top to bottom: where they are (the progress bar), what happens next and
 * the button for it, the documents and where they live, the pay the letters
 * print, and what the workflow did, newest first.
 */
export const PreHireOnboardingPanel = ({ offerId }: { readonly offerId: string }) => {
  const { theme } = useTheme();
  const confirm = useConfirm();
  const { data, loading, refetch, startPolling, stopPolling } = useQuery<{
    readonly onboardingForOffer: HrCase | null;
  }>(ONBOARDING_FOR_OFFER_QUERY, { variables: { offerId } });
  const [runStep, { loading: starting }] = useMutation(RUN_ONBOARDING_STEP_MUTATION);
  const [setDocument, { loading: savingDocument }] = useMutation(SET_ONBOARDING_DOCUMENT_MUTATION);
  const [extendOffer, { loading: extending }] = useMutation(EXTEND_PRE_HIRE_OFFER_MUTATION);
  const [activate, { loading: activating }] = useMutation(ACTIVATE_PRE_HIRE_MUTATION);
  const [deactivate] = useMutation(DEACTIVATE_PRE_HIRE_MUTATION);
  const [emailInvite, { loading: emailingInvite }] = useMutation(EMAIL_PRE_HIRE_INVITE_MUTATION);
  const [setSalaries, { loading: savingSalaries }] = useMutation(SET_ONBOARDING_SALARIES_MUTATION);
  const [markContractSent, { loading: markingSent }] = useMutation(
    MARK_ONBOARDING_CONTRACT_SENT_MUTATION,
  );
  // The monthly salary being edited, in the offer's currency (the employer's).
  const [salaryDraft, setSalaryDraft] = useState<string | null>(null);
  const [folderDraft, setFolderDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const onboarding = data?.onboardingForOffer ?? null;
  const running = onboarding?.runs.find(inFlight) ?? null;
  // Poll while something is moving on its own: the case being opened right
  // after the offer went out, a workflow step, or the candidate mid-way.
  const live =
    !loading &&
    (onboarding === null ||
      running !== null ||
      onboarding.status === 'offerDraft' ||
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
  const act = async (
    work: () => Promise<unknown>,
    success: string,
    fallback: string,
  ): Promise<void> => {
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
      <div className="onb">
        <p className="onb-muted" role="status">
          Preparing the offer draft…
        </p>
      </div>
    );
  }

  const name = firstName(onboarding.candidateName);
  const closed = onboarding.status === 'declined' || onboarding.status === 'deactivated';
  const expired = offerExpired(onboarding);
  // Only the offer's own currency is needed: the automation works out the other.
  const salariesSet = onboarding.monthlySalary > 0;
  const lastRun = (step: OnboardingAutomationStep): Run | null =>
    onboarding.runs.find((run) => run.step === step) ?? null;
  const offerRun = lastRun('offer');
  const contractRun = lastRun('contract');
  const onboardingChip =
    onboarding.offerStatus === 'draft'
      ? { label: 'Offer draft', color: 'gray' as const }
      : caseChip[onboarding.status];
  const icon = (Icon: TablerIcon, className?: string) => (
    <Icon
      aria-hidden="true"
      className={className}
      size={theme.icon.size.sm}
      stroke={theme.icon.stroke.sm}
    />
  );

  // ---- Actions ----

  const run = (step: OnboardingAutomationStep, label: string) =>
    void act(
      () => runStep({ variables: { input: { offerId, step } } }),
      `${label} started. This usually takes under a minute.`,
      'Could not start the step.',
    );

  const copyInvite = async (url: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Portal link copied.');
    } catch {
      setError('Could not copy. Select the link and copy it by hand.');
    }
  };

  const onEmailInvite = () =>
    void act(
      async () => {
        const confirmed = await confirm({
          title: `Email ${onboarding.candidateName} their portal link again?`,
          body: `The offer email already carried it. This sends it on its own to ${onboarding.personalEmail}.`,
          confirmLabel: 'Email the link',
        });
        if (!confirmed) return false;
        await emailInvite({ variables: { offerId } });
        return true;
      },
      `Portal link emailed to ${onboarding.personalEmail}.`,
      'Could not email the link.',
    );

  const onExtend = () =>
    void act(
      () => extendOffer({ variables: { offerId } }),
      onboarding.firstSignedInAt
        ? 'Offer extended.'
        : `Offer extended with a new portal link. The one in the offer email no longer works, so send ${name} the new one.`,
      'Could not extend the offer.',
    );

  const onActivate = () =>
    void act(
      async () => {
        const confirmed = await confirm({
          title: `Make ${onboarding.candidateName} an employee?`,
          body: 'Their login becomes a full employee login: leave, attendance, profile and the rest of the workspace.',
          confirmLabel: 'Make employee',
        });
        if (!confirmed) return false;
        await activate({ variables: { offerId } });
        return true;
      },
      `${name} is now an employee.`,
      'Could not activate.',
    );

  const onClose = () =>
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
    );

  const saveSalaries = () =>
    void act(
      async () => {
        if (!salaryDraft) return false;
        await setSalaries({
          variables: { input: { offerId, monthlySalary: Number(salaryDraft) } },
        });
        setSalaryDraft(null);
        return true;
      },
      'Salary saved.',
      'Could not save the salary.',
    );

  const saveFolder = () =>
    void act(
      async () => {
        const url = (folderDraft ?? '').trim() || null;
        await setDocument({ variables: { input: { offerId, kind: 'documentsFolder', url } } });
        setFolderDraft(null);
      },
      'Folder link saved.',
      'Could not save the folder link.',
    );

  const onMarkContractSent = () =>
    void act(
      async () => {
        const confirmed = await confirm({
          title: 'Mark the contract as sent?',
          body: `Only continue once you have emailed the contract to ${onboarding.personalEmail}. ${name} can then sign it in their portal.`,
          confirmLabel: 'Mark sent',
        });
        if (!confirmed) return false;
        await markContractSent({ variables: { offerId } });
        return true;
      },
      `Contract marked as sent. ${name} can sign it in their portal now.`,
      'Could not mark the contract as sent.',
    );

  // Making them again replaces a contract HR may already have sent, so that
  // case asks first: the new one has to be reviewed and sent again.
  const onMakeContract = async (): Promise<void> => {
    if (onboarding.contractSentAt) {
      const confirmed = await confirm({
        title: 'Make the documents again?',
        body: `The new contract replaces the one you sent ${name}. Review it and send it again afterwards.`,
        confirmLabel: 'Make again',
      });
      if (!confirmed) return;
    }
    run('contract', 'Contract and salary letter');
  };

  const contractButton = (label: string, primary: boolean) => (
    <button
      className={primary ? 'button button-primary' : 'button button-secondary'}
      disabled={!onboarding.automationReady || !salariesSet || starting || running !== null}
      type="button"
      onClick={() => void onMakeContract()}
    >
      {icon(IconPlayerPlay)}
      {label}
    </button>
  );

  // ---- Where they are ----

  const accepted = onboarding.status === 'accepted' || onboarding.status === 'active';
  // A withdrawn offer may never have gone out, so its status alone does not
  // say "sent". Older rows without a sent time fall back on the status.
  const offerSent =
    onboarding.offerSentAt !== null ||
    onboarding.offerStatus === 'sent' ||
    onboarding.offerStatus === 'accepted' ||
    onboarding.offerStatus === 'declined';
  const stages: readonly Stage[] = (() => {
    const raw: { label: string; done: boolean; note: string | null }[] = [
      {
        label: offerSent ? 'Offer sent' : 'Offer draft',
        done: offerSent,
        note: !offerSent
          ? closed
            ? 'Never sent'
            : offerRun?.status === 'succeeded'
              ? 'Ready to review in Gmail'
              : null
          : onboarding.status === 'invited'
            ? `Valid to ${shortDate(onboarding.offerValidUntil)}`
            : null,
      },
      {
        label: onboarding.status === 'declined' ? 'Declined' : 'Accepted',
        done: accepted,
        note: onboarding.respondedAt ? shortDate(onboarding.respondedAt) : null,
      },
      {
        label: 'Details',
        done: onboarding.formSubmittedAt !== null,
        note: onboarding.formSubmittedAt ? shortDate(onboarding.formSubmittedAt) : null,
      },
      {
        label: 'Contract signed',
        done: onboarding.contractSignedAt !== null,
        note: onboarding.contractSignedAt
          ? shortDate(onboarding.contractSignedAt)
          : onboarding.contractSentAt
            ? `Sent ${shortDate(onboarding.contractSentAt)}`
            : null,
      },
      {
        label: 'Employee',
        done: onboarding.status === 'active',
        note: onboarding.activatedAt ? shortDate(onboarding.activatedAt) : null,
      },
    ];
    const currentIndex = raw.findIndex((stage) => !stage.done);
    return raw.map((stage, index): Stage => ({
      label: stage.label,
      note: stage.note,
      state: stage.done
        ? 'done'
        : index === currentIndex
          ? closed
            ? 'stopped'
            : 'current'
          : 'upcoming',
    }));
  })();

  // ---- What happens next ----

  const next: NextStep = (() => {
    if (onboarding.hireIssue) {
      return {
        tone: 'problem',
        title: 'They accepted, but the hire could not be finished',
        body: (
          <>{onboarding.hireIssue} Fix that, then use “Record acceptance & hire” on the offer.</>
        ),
      };
    }
    if (onboarding.status === 'declined') {
      return {
        tone: 'problem',
        title: `${name} declined the offer`,
        body: 'Their portal login no longer works.',
      };
    }
    if (onboarding.status === 'deactivated') {
      return {
        tone: 'problem',
        title: 'Onboarding closed',
        body: onboarding.deactivationReason ?? 'Their portal login no longer works.',
      };
    }
    if (onboarding.status === 'active') {
      return {
        tone: 'done',
        title: `${name} is an employee`,
        body: onboarding.activatedAt
          ? `Since ${shortDate(onboarding.activatedAt)}.`
          : 'Onboarding is complete.',
      };
    }
    if (running) {
      return {
        tone: 'busy',
        title:
          running.step === 'offer'
            ? 'Drafting the offer letter…'
            : 'Making the contract and salary letter…',
        body: 'The workflow is working on it. This usually takes under a minute; the documents appear below.',
      };
    }
    if (onboarding.offerStatus === 'draft') {
      if (offerRun?.status === 'failed') {
        return {
          tone: 'problem',
          title: 'The offer email draft could not be prepared',
          body: offerRun.message ?? 'Check Settings → Automations, then retry the offer draft.',
        };
      }
      // A draft made while the email had no portal login (before the HRMS
      // refused those) was written without the link, so it must not be sent.
      // (An expired draft has no link either; that is a different problem.)
      if (
        offerRun?.status === 'succeeded' &&
        !onboarding.inviteUrl &&
        new Date(onboarding.offerValidUntil).getTime() > Date.now()
      ) {
        return {
          tone: 'problem',
          title: 'This draft has no portal link',
          body: 'The email already belongs to an employee login, so the portal can’t sign them in. Don’t send the draft: delete it in Gmail, withdraw this offer, and make a new one with a different email.',
        };
      }
      if (offerRun?.status === 'succeeded') {
        return {
          tone: 'action',
          title: 'Review and send the offer email',
          body: onboarding.inviteUrl
            ? `Open the Gmail draft, check it and send it. It carries ${name}’s portal link, so it is the only email they need. Then click Mark sent on the offer.`
            : 'Open the Gmail draft, review it, and send it there. Then mark the offer as sent in the HRMS.',
          actions: (
            <a
              className="button button-primary"
              href={onboarding.offerDraftUrl ?? GMAIL_DRAFTS_URL}
              rel="noreferrer"
              target="_blank"
            >
              {icon(IconMail)}
              Open Gmail draft
            </a>
          ),
        };
      }
      return {
        tone: onboarding.automationReady ? 'busy' : 'problem',
        title: onboarding.automationReady
          ? 'Preparing the offer email draft…'
          : 'Offer automation is not ready',
        body: onboarding.automationReady
          ? 'The HRMS is asking the workflow to prepare a Gmail draft.'
          : onboarding.inviteUrl
            ? `Connect the webhook and server secret in Settings → Automations to generate the draft. To send the offer yourself, put ${name}’s portal link in the email, then click Mark sent on the offer.`
            : 'Connect the webhook and server secret in Settings → Automations to generate the draft.',
        actions:
          !onboarding.automationReady && onboarding.inviteUrl ? (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => void copyInvite(onboarding.inviteUrl as string)}
            >
              {icon(IconCopy)}
              Copy portal link
            </button>
          ) : undefined,
      };
    }
    if (onboarding.status === 'offerDraft') {
      return {
        tone: 'busy',
        title: 'The offer was sent; opening the candidate portal…',
        body: 'The HRMS is preparing the candidate’s portal access.',
      };
    }
    if (onboarding.status === 'invited') {
      if (expired) {
        return {
          tone: 'problem',
          title: 'The offer has expired',
          body: `It ran out on ${shortDateTime(onboarding.offerValidUntil)}. Extend it to give ${name} more time.`,
          actions: (
            <button
              className="button button-primary"
              disabled={extending}
              type="button"
              onClick={onExtend}
            >
              Extend offer
            </button>
          ),
        };
      }
      if (
        onboarding.offerStatus === 'sent' &&
        !onboarding.firstSignedInAt &&
        !onboarding.inviteUrl
      ) {
        return {
          tone: 'waiting',
          title: 'The offer is sent; no separate portal invite was created',
          body: 'This email already has an employee login. HR can record the candidate’s response from the offer controls.',
        };
      }
      if (
        onboarding.offerStatus === 'sent' &&
        !onboarding.firstSignedInAt &&
        onboarding.inviteUrl
      ) {
        // The offer email carried the portal link; these are for when it went
        // astray.
        return {
          tone: 'waiting',
          title: `Waiting for ${name} to open the offer`,
          body: `The offer email has ${name}’s portal link, valid until ${shortDateTime(onboarding.offerValidUntil)}. If they cannot find it, send the link again.`,
          actions: (
            <>
              <button
                className="button button-secondary"
                type="button"
                onClick={() => void copyInvite(onboarding.inviteUrl as string)}
              >
                {icon(IconCopy)}
                Copy portal link
              </button>
              {onboarding.inviteEmailAvailable ? (
                <button
                  className="button button-secondary"
                  disabled={emailingInvite}
                  type="button"
                  onClick={onEmailInvite}
                >
                  {icon(IconMail)}
                  Email the link again
                </button>
              ) : null}
              <button
                className="button button-secondary"
                disabled={extending}
                type="button"
                onClick={onExtend}
              >
                Extend offer
              </button>
            </>
          ),
        };
      }
      return {
        tone: 'waiting',
        title: `Waiting for ${name} to accept the offer`,
        body: `They have opened their portal. The offer is valid until ${shortDateTime(onboarding.offerValidUntil)}.`,
        actions: (
          <button
            className="button button-secondary"
            disabled={extending}
            type="button"
            onClick={onExtend}
          >
            Extend offer
          </button>
        ),
      };
    }
    // Accepted from here on.
    if (!onboarding.formSubmittedAt) {
      return {
        tone: 'waiting',
        title: `Waiting for ${name}’s details`,
        body: 'They fill in their CNIC, address and bank details in their portal. The contract needs them.',
      };
    }
    if (!onboarding.contractUrl) {
      return {
        tone: contractRun?.status === 'failed' || !salariesSet ? 'problem' : 'action',
        title:
          contractRun?.status === 'failed'
            ? 'The contract could not be made'
            : 'Make the contract and salary letter',
        body: !onboarding.automationReady
          ? 'The workflow is not connected yet (Settings → Automations). Until then, make them by hand and put them in their Drive folder.'
          : !salariesSet
            ? 'Add the monthly salary below first. The letters print it.'
            : contractRun?.status === 'failed'
              ? `${contractRun.message ?? 'No reason given.'} Fix that, then try again.`
              : `${name}’s details are in. The documents are made automatically; if they have not started, make them here. They go to Slack for review, not to ${name}.`,
        actions: contractButton(
          contractRun?.status === 'failed' ? 'Try again' : 'Make documents',
          true,
        ),
      };
    }
    if (!onboarding.contractSentAt) {
      return {
        tone: 'action',
        title: `Review and send ${name}’s contract`,
        body: (
          <>
            Check the contract and salary letter below, then email the contract to{' '}
            <strong>{onboarding.personalEmail}</strong> from Gmail. Mark it sent so {name} can sign
            it in their portal. {name} cannot see it until then.
          </>
        ),
        actions: (
          <>
            <button
              className="button button-primary"
              disabled={markingSent}
              type="button"
              onClick={onMarkContractSent}
            >
              {icon(IconSend)}
              Mark contract sent
            </button>
            <a
              className="button button-secondary"
              href={contractEmailUrl(onboarding.personalEmail, onboarding.employerName)}
              rel="noreferrer"
              target="_blank"
            >
              {icon(IconMail)}
              Write the email
            </a>
          </>
        ),
      };
    }
    if (!onboarding.contractSignedAt) {
      return {
        tone: 'waiting',
        title: `Waiting for ${name} to sign`,
        body: `You sent the contract ${shortDate(onboarding.contractSentAt)}. ${name} signs it in their portal.`,
      };
    }
    return {
      tone: 'action',
      title: `Make ${name} an employee`,
      body: `Everything is done: offer accepted, details in, contract signed ${shortDate(onboarding.contractSignedAt)}.`,
      actions: (
        <button
          className="button button-primary"
          disabled={activating}
          type="button"
          onClick={onActivate}
        >
          {icon(IconUserCheck)}
          Make employee
        </button>
      ),
    };
  })();
  const NextIcon = NEXT_ICON[next.tone];

  // ---- The documents ----

  const offerLetter: DocumentState =
    offerRun && inFlight(offerRun)
      ? { text: 'Drafting…', tone: 'busy' }
      : offerRun?.status === 'succeeded'
        ? { text: 'Gmail draft ready to review and send', tone: 'done' }
        : offerRun?.status === 'failed'
          ? { text: offerRun.message ?? 'The draft failed', tone: 'problem' }
          : { text: 'Not drafted yet', tone: 'waiting' };
  const contractBusy = contractRun !== null && inFlight(contractRun);
  const contract: DocumentState = onboarding.contractSignedAt
    ? { text: `Signed ${shortDate(onboarding.contractSignedAt)}`, tone: 'done' }
    : contractBusy
      ? { text: 'Being made…', tone: 'busy' }
      : onboarding.contractUrl && onboarding.contractSentAt
        ? {
            text: `Sent ${shortDate(onboarding.contractSentAt)}, waiting for their signature`,
            tone: 'done',
          }
        : onboarding.contractUrl
          ? { text: 'Ready for you to review and send', tone: 'done' }
          : { text: 'Not made yet', tone: 'waiting' };
  const salaryLetter: DocumentState = onboarding.salaryLetterUrl
    ? { text: 'Ready', tone: 'done' }
    : contractBusy
      ? { text: 'Being made…', tone: 'busy' }
      : contractRun?.status === 'succeeded' && onboarding.contractUrl
        ? { text: contractRun.message ?? 'Not needed', tone: 'done' }
        : { text: 'Not made yet', tone: 'waiting' };

  const documentRow = (
    label: string,
    state: DocumentState,
    links: readonly { readonly label: string; readonly url: string | null }[],
    extra?: ReactNode,
  ) => (
    <li className="onb-doc">
      <span className={`onb-doc-dot is-${state.tone}`} aria-hidden="true">
        {state.tone === 'done'
          ? icon(IconCheck)
          : state.tone === 'busy'
            ? icon(IconLoader2, 'onb-spin')
            : null}
      </span>
      <div className="onb-doc-text">
        <span className="onb-doc-name">{label}</span>
        <span className={state.tone === 'problem' ? 'onb-doc-state is-problem' : 'onb-doc-state'}>
          {state.text}
        </span>
      </div>
      <div className="onb-doc-links">
        {links
          .filter((link): link is { label: string; url: string } => Boolean(link.url))
          .map((link) => (
            <a
              className="button button-secondary"
              href={link.url}
              key={link.label}
              rel="noreferrer"
              target="_blank"
            >
              {link.label}
              {icon(IconExternalLink)}
            </a>
          ))}
        {extra}
      </div>
    </li>
  );

  return (
    <div className="onb">
      <header className="onb-head">
        <div className="onb-head-text">
          <div className="onb-head-title">
            <span>Onboarding</span>
            <StatusChip color={onboardingChip.color} label={onboardingChip.label} />
          </div>
          <span className="onb-muted">
            {[
              onboarding.employeeNumber && !/^EMP-/i.test(onboarding.employeeNumber)
                ? onboarding.employeeNumber
                : null,
              `${basisLabels[onboarding.employmentBasis]} ${onboarding.jobTitle} at ${onboarding.employerName}`,
              `starts ${shortDate(onboarding.startDate)}`,
              onboarding.personalEmail,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
        {/* A closed case no longer changes, so there is nothing to refresh. */}
        {!closed || running ? (
          <button
            aria-label="Refresh onboarding"
            className="icon-button"
            type="button"
            onClick={() => void refetch()}
          >
            <IconRefresh
              aria-hidden="true"
              size={theme.icon.size.md}
              stroke={theme.icon.stroke.md}
            />
          </button>
        ) : null}
      </header>

      <ol aria-label="Onboarding progress" className="onb-stages">
        {stages.map((stage) => (
          <li className={`onb-stage is-${stage.state}`} key={stage.label}>
            <span aria-hidden="true" className="onb-stage-marker">
              {stage.state === 'done'
                ? icon(IconCheck)
                : stage.state === 'stopped'
                  ? icon(IconX)
                  : null}
            </span>
            <span className="onb-stage-label">
              {stage.label}
              <span className="sr-only">
                {stage.state === 'done'
                  ? ', done'
                  : stage.state === 'current'
                    ? ', in progress'
                    : stage.state === 'stopped'
                      ? ', stopped'
                      : ''}
              </span>
            </span>
            {stage.note ? <span className="onb-stage-note">{stage.note}</span> : null}
          </li>
        ))}
      </ol>

      {error ? (
        <p className="auth-error onb-message" role="alert">
          {error}
        </p>
      ) : null}
      <p aria-live="polite" className="form-success onb-message onb-notice" role="status">
        {notice ?? ''}
      </p>

      <section aria-label="Next step" className={`onb-next is-${next.tone}`}>
        <span className="onb-next-icon" aria-hidden="true">
          <NextIcon
            className={next.tone === 'busy' ? 'onb-spin' : undefined}
            size={theme.icon.size.md}
            stroke={theme.icon.stroke.md}
          />
        </span>
        <div className="onb-next-text">
          <span className="onb-next-title">{next.title}</span>
          <span className="onb-next-body">{next.body}</span>
          {next.actions ? <div className="onb-actions">{next.actions}</div> : null}
        </div>
      </section>

      {!closed ? (
        <section aria-labelledby={`onb-docs-${offerId}`} className="onb-card">
          <div className="onb-card-head">
            <span className="onb-card-title" id={`onb-docs-${offerId}`}>
              Documents
            </span>
            {onboarding.documentsFolderUrl ? (
              <a
                className="onb-link"
                href={onboarding.documentsFolderUrl}
                rel="noreferrer"
                target="_blank"
              >
                {icon(IconFolder)}
                Drive folder
              </a>
            ) : null}
          </div>
          <ul className="onb-docs">
            {documentRow(
              'Offer letter',
              offerLetter,
              offerRun?.status === 'succeeded'
                ? [
                    {
                      label: onboarding.offerDraftUrl ? 'Open Gmail draft' : 'Open Gmail drafts',
                      url: onboarding.offerDraftUrl ?? GMAIL_DRAFTS_URL,
                    },
                  ]
                : [],
              onboarding.offerStatus === 'draft' &&
                onboarding.automationReady &&
                (offerRun === null || offerRun.status === 'failed') ? (
                <button
                  className="button button-secondary"
                  disabled={starting || running !== null}
                  type="button"
                  onClick={() => run('offer', 'Offer letter')}
                >
                  {offerRun ? 'Retry draft' : 'Draft offer'}
                </button>
              ) : null,
            )}
            {documentRow('Contract', contract, [{ label: 'Open', url: onboarding.contractUrl }])}
            {documentRow('Salary account letter', salaryLetter, [
              { label: 'Open', url: onboarding.salaryLetterUrl },
            ])}
          </ul>
          <div className="onb-card-foot">
            {folderDraft === null ? (
              <button
                className="link-button"
                type="button"
                onClick={() => setFolderDraft(onboarding.documentsFolderUrl ?? '')}
              >
                {onboarding.documentsFolderUrl
                  ? 'Change folder link'
                  : 'Add the Drive folder link by hand'}
              </button>
            ) : (
              <div className="onb-inline-edit">
                <input
                  aria-label="Google Drive folder link"
                  autoComplete="off"
                  inputMode="url"
                  name="drive-folder"
                  placeholder="https://drive.google.com/drive/folders/…"
                  spellCheck={false}
                  type="url"
                  value={folderDraft}
                  onChange={(event) => setFolderDraft(event.target.value)}
                />
                <button
                  className="button button-primary"
                  disabled={savingDocument}
                  type="button"
                  onClick={saveFolder}
                >
                  Save
                </button>
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => setFolderDraft(null)}
                >
                  Cancel
                </button>
              </div>
            )}
            {onboarding.contractUrl &&
            onboarding.status === 'accepted' &&
            !onboarding.contractSignedAt
              ? contractButton('Make again', false)
              : null}
          </div>
        </section>
      ) : null}

      {!closed ? (
        <section aria-label="Pay on the letters" className="onb-card onb-pay">
          <div className="onb-pay-row">
            <div className="onb-pay-text">
              <span className="onb-card-title">Monthly salary on the letters</span>
              {salaryDraft === null ? (
                <span className={salariesSet ? 'onb-muted' : 'onb-muted is-problem'}>
                  {salariesSet
                    ? formatMoney(onboarding.monthlySalary, onboarding.salaryCurrency)
                    : 'Missing. The letters print it.'}
                </span>
              ) : null}
            </div>
            {salaryDraft === null ? (
              <button
                aria-label="Edit the monthly salary"
                className="icon-button"
                type="button"
                onClick={() => setSalaryDraft(salariesSet ? String(onboarding.monthlySalary) : '')}
              >
                <IconPencil
                  aria-hidden="true"
                  size={theme.icon.size.md}
                  stroke={theme.icon.stroke.md}
                />
              </button>
            ) : null}
          </div>
          {salaryDraft !== null ? (
            <div className="onb-inline-edit">
              <label className="onb-money">
                <span>{onboarding.salaryCurrency}</span>
                <input
                  aria-label={`Monthly salary in ${onboarding.salaryCurrency}`}
                  autoComplete="off"
                  inputMode="decimal"
                  min={1}
                  name="monthly-salary"
                  type="number"
                  value={salaryDraft}
                  onChange={(event) => setSalaryDraft(event.target.value)}
                />
              </label>
              <button
                className="button button-primary"
                disabled={savingSalaries || !(Number(salaryDraft) > 0)}
                type="button"
                onClick={saveSalaries}
              >
                Save
              </button>
              <button
                className="button button-secondary"
                type="button"
                onClick={() => setSalaryDraft(null)}
              >
                Cancel
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {onboarding.runs.length > 0 ? (
        <details
          className="onb-activity"
          // On a closed case an old failure is history, not something to fix.
          open={running !== null || (!closed && onboarding.runs[0]?.status === 'failed')}
        >
          <summary>
            {icon(IconChevronRight, 'onb-activity-chevron')}
            Activity
            <span className="onb-muted">{onboarding.runs.length}</span>
          </summary>
          <ol className="onb-timeline">
            {onboarding.runs.map((item) => (
              <li className={`onb-event is-${item.status}`} key={item.id}>
                <span aria-hidden="true" className="onb-event-marker">
                  {item.status === 'succeeded'
                    ? icon(IconCheck)
                    : item.status === 'failed'
                      ? icon(IconX)
                      : icon(IconLoader2, 'onb-spin')}
                </span>
                <div className="onb-event-text">
                  <span className="onb-event-title">
                    {STEP_TITLES[item.step]}{' '}
                    <span className="onb-event-status">· {RUN_TEXT[item.status]}</span>
                  </span>
                  <span className="onb-muted">{shortDateTime(item.createdAt)}</span>
                  {item.message ? (
                    <span
                      className={
                        item.status === 'failed' && !closed
                          ? 'onb-event-message is-problem'
                          : 'onb-event-message'
                      }
                    >
                      {item.message}
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </details>
      ) : null}

      {!closed && onboarding.status !== 'active' ? (
        <footer className="onb-foot">
          <button className="link-button onb-close" type="button" onClick={onClose}>
            Close onboarding
          </button>
        </footer>
      ) : null}
    </div>
  );
};
