import { useMutation } from '@apollo/client';
import { formatDate, formatMoney } from '@hrms/shared';
import {
  IconCheck,
  IconExternalLink,
  IconFileText,
  IconLogout,
  IconSignature,
} from '@tabler/icons-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { useQuery } from '../../../app/apollo-hooks';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import { useTheme } from '../../../providers/theme/useTheme';
import { useAuth } from '../../auth/hooks/useAuth';
import {
  MY_PRE_HIRE_ONBOARDING_QUERY,
  RESPOND_TO_OFFER_MUTATION,
  SIGN_ONBOARDING_CONTRACT_MUTATION,
} from '../graphql/onboarding.operations';
import {
  basisLabels,
  daysLabel,
  errorMessage,
  monthlyPay,
  offerExpired,
  sameName,
  type PreHireOnboarding,
} from '../onboarding.shared';

type MyOnboardingData = { readonly myPreHireOnboarding: PreHireOnboarding };

const POLL_MS = 4000;

type StepState = 'done' | 'current' | 'upcoming';

/** The restricted surface a pre-hire signs in to: their own layout, no app chrome. */
export const PreHireLayout = ({
  employerName,
  children,
}: {
  readonly employerName: string | null;
  readonly children: ReactNode;
}) => {
  const { theme } = useTheme();
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="prehire-surface">
      <header className="prehire-topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            T
          </div>
          <div>
            <div className="brand-name">Tethr</div>
            {employerName ? <div className="prehire-employer">Onboarding with {employerName}</div> : null}
          </div>
        </div>
        <button
          className="button button-secondary"
          type="button"
          onClick={() => {
            void logout().then(() => navigate('/login', { replace: true }));
          }}
        >
          <IconLogout aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
          Log out
        </button>
      </header>
      <main className="prehire-main">{children}</main>
    </div>
  );
};

const Step = ({
  number,
  title,
  state,
  summary,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly state: StepState;
  readonly summary?: string | null;
  readonly children?: ReactNode;
}) => {
  const { theme } = useTheme();
  return (
    <section className={`prehire-step is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
      <div className="prehire-step-marker" aria-hidden="true">
        {state === 'done' ? <IconCheck size={theme.icon.size.sm} stroke={theme.icon.stroke.lg} /> : number}
      </div>
      <div className="prehire-step-body">
        <h2 className="prehire-step-title">{title}</h2>
        {summary ? <p className="prehire-step-summary">{summary}</p> : null}
        {state === 'current' && children ? <div className="prehire-step-content">{children}</div> : null}
      </div>
    </section>
  );
};

const SignatureField = ({
  id,
  expectedName,
  value,
  onChange,
}: {
  readonly id: string;
  readonly expectedName: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) => (
  <div className="field">
    <label htmlFor={id}>Type your full name to sign</label>
    <input
      autoComplete="name"
      id={id}
      name={id}
      spellCheck={false}
      type="text"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
    <p className="field-hint">Exactly as shown: {expectedName}</p>
  </div>
);

/**
 * The pre-hire portal: the offer to accept, the onboarding form, the contract
 * to sign, then a wait for Tethr to switch on the full account. Each step
 * unlocks the next; finished steps collapse to a one-line summary.
 */
export const PreHirePortalPage = () => {
  const { theme } = useTheme();
  const confirm = useConfirm();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const { data, loading, error, refetch, startPolling, stopPolling } = useQuery<MyOnboardingData>(
    MY_PRE_HIRE_ONBOARDING_QUERY,
  );
  const [respond, { loading: responding }] = useMutation(RESPOND_TO_OFFER_MUTATION);
  const [signContract, { loading: signing }] = useMutation(SIGN_ONBOARDING_CONTRACT_MUTATION);
  const [offerName, setOfferName] = useState('');
  const [contractName, setContractName] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const onboarding = data?.myPreHireOnboarding ?? null;
  // Waiting on the back office: the record being created after acceptance, or
  // the contract being drafted. Poll gently until it lands.
  const waiting =
    onboarding !== null &&
    onboarding.status === 'accepted' &&
    (!onboarding.hasEmployeeRecord || (onboarding.formSubmittedAt !== null && !onboarding.contractUrl));

  useEffect(() => {
    if (waiting) {
      startPolling(POLL_MS);
      return () => stopPolling();
    }
    stopPolling();
    return undefined;
  }, [waiting, startPolling, stopPolling]);

  if (loading) {
    return (
      <PreHireLayout employerName={null}>
        <p className="page-subtitle">Loading your onboarding…</p>
      </PreHireLayout>
    );
  }
  if (error || onboarding === null) {
    return (
      <PreHireLayout employerName={null}>
        <p className="auth-error" role="alert">
          {error?.message ?? 'We could not find your onboarding.'} Email{' '}
          <a href="mailto:hr@tethrhq.com">hr@tethrhq.com</a> if this keeps happening.
        </p>
      </PreHireLayout>
    );
  }

  const firstName = onboarding.candidateName.split(' ')[0];
  const expired = offerExpired(onboarding);
  const accepted = onboarding.status === 'accepted' || onboarding.status === 'active';

  const onRespond = async (accept: boolean): Promise<void> => {
    setActionError(null);
    if (!sameName(offerName, onboarding.candidateName)) {
      setActionError(`Type your full name exactly as shown: ${onboarding.candidateName}.`);
      return;
    }
    if (!accept) {
      const confirmed = await confirm({
        title: 'Decline this offer?',
        body: `${onboarding.employerName} will be told you declined. Your portal closes and this can’t be undone here.`,
        confirmLabel: 'Decline offer',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    try {
      await respond({ variables: { input: { accept, fullName: offerName } } });
      await refetch();
    } catch (cause) {
      setActionError(errorMessage(cause, 'Could not record your answer.'));
    }
  };

  const onSign = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setActionError(null);
    if (!sameName(contractName, onboarding.candidateName)) {
      setActionError(`Type your full name exactly as shown: ${onboarding.candidateName}.`);
      return;
    }
    try {
      await signContract({ variables: { input: { fullName: contractName } } });
      await refetch();
    } catch (cause) {
      setActionError(errorMessage(cause, 'Could not sign the contract.'));
    }
  };

  if (onboarding.status === 'declined' || onboarding.status === 'deactivated') {
    return (
      <PreHireLayout employerName={onboarding.employerName}>
        <div className="prehire-hero">
          <h1 className="prehire-title">This onboarding is closed</h1>
          <p className="prehire-subtitle">
            {onboarding.status === 'declined'
              ? 'You declined the offer. Thank you for letting us know.'
              : 'Tethr has closed this onboarding.'}{' '}
            Questions? Email <a href="mailto:hr@tethrhq.com">hr@tethrhq.com</a>.
          </p>
        </div>
      </PreHireLayout>
    );
  }

  const offerState: StepState = accepted ? 'done' : 'current';
  const formState: StepState = onboarding.formSubmittedAt ? 'done' : accepted ? 'current' : 'upcoming';
  const contractState: StepState = onboarding.contractSignedAt
    ? 'done'
    : onboarding.formSubmittedAt
      ? 'current'
      : 'upcoming';
  const finalState: StepState = onboarding.status === 'active' ? 'done' : onboarding.contractSignedAt ? 'current' : 'upcoming';

  return (
    <PreHireLayout employerName={onboarding.employerName}>
      <div className="prehire-hero">
        <h1 className="prehire-title">Welcome, {firstName}</h1>
        <p className="prehire-subtitle">
          {onboarding.jobTitle} at {onboarding.employerName}, starting {formatDate(onboarding.startDate)}.
          A few steps and you are ready for day one.
        </p>
      </div>

      {actionError ? (
        <p className="auth-error" role="alert">
          {actionError}
        </p>
      ) : null}

      <div className="prehire-steps">
        <Step
          number={1}
          state={offerState}
          summary={accepted && onboarding.respondedAt ? `Accepted on ${formatDate(onboarding.respondedAt)}` : null}
          title="Review and accept your offer"
        >
          <dl className="prehire-terms">
            <div>
              <dt>Role</dt>
              <dd>{onboarding.jobTitle}</dd>
            </div>
            <div>
              <dt>Employer</dt>
              <dd>{onboarding.employerName}</dd>
            </div>
            <div>
              <dt>Start date</dt>
              <dd>{formatDate(onboarding.startDate)}</dd>
            </div>
            <div>
              <dt>Engagement</dt>
              <dd>
                {basisLabels[onboarding.employmentBasis]}
                {onboarding.partTimeStartDate
                  ? ` · ${formatDate(onboarding.partTimeStartDate)} to ${formatDate(onboarding.partTimeEndDate ?? onboarding.partTimeStartDate)}`
                  : ''}
              </dd>
            </div>
            <div>
              <dt>Monthly salary</dt>
              <dd className="prehire-number">{monthlyPay(onboarding)}</dd>
            </div>
            <div>
              <dt>Annual salary</dt>
              <dd className="prehire-number">
                {formatMoney(onboarding.annualSalary, onboarding.salaryCurrency)}
              </dd>
            </div>
            <div>
              <dt>Probation</dt>
              <dd>{daysLabel(onboarding.probationDays)}</dd>
            </div>
            <div>
              <dt>Notice period</dt>
              <dd>{daysLabel(onboarding.noticePeriodDays)}</dd>
            </div>
          </dl>
          {onboarding.offerLetterUrl ? (
            <a className="button button-secondary" href={onboarding.offerLetterUrl} rel="noreferrer" target="_blank">
              <IconFileText aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
              Read the offer letter
              <IconExternalLink aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
            </a>
          ) : null}
          {expired ? (
            <p className="auth-error" role="alert">
              This offer expired on {formatDate(onboarding.offerValidUntil)}. Email{' '}
              <a href="mailto:hr@tethrhq.com">hr@tethrhq.com</a> if you would still like to accept it.
            </p>
          ) : (
            <p className="prehire-copy">Please answer by {formatDate(onboarding.offerValidUntil)}.</p>
          )}
          <SignatureField
            expectedName={onboarding.candidateName}
            id="offer-signature"
            value={offerName}
            onChange={setOfferName}
          />
          <div className="prehire-actions">
            <button
              className="button button-primary"
              disabled={responding || expired}
              type="button"
              onClick={() => void onRespond(true)}
            >
              <IconSignature aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
              {responding ? 'Saving…' : 'Accept offer'}
            </button>
            <button
              className="button button-secondary"
              disabled={responding || expired}
              type="button"
              onClick={() => void onRespond(false)}
            >
              Decline
            </button>
          </div>
        </Step>

        <Step
          number={2}
          state={formState}
          summary={
            onboarding.formSubmittedAt
              ? `Submitted on ${formatDate(onboarding.formSubmittedAt)}`
              : formState === 'upcoming'
                ? 'Your personal, bank and emergency-contact details.'
                : null
          }
          title="Fill in your onboarding form"
        >
          {onboarding.hasEmployeeRecord ? (
            <>
              <p className="prehire-copy">
                Your personal details, CNIC, bank account and an emergency contact. It takes about ten
                minutes and saves as you go through the steps.
              </p>
              <Link className="button button-primary" to="/welcome/form">
                Open the onboarding form
              </Link>
            </>
          ) : (
            <p className="prehire-copy" role="status">
              Setting up your employee record… this takes a few seconds.
            </p>
          )}
        </Step>

        <Step
          number={3}
          state={contractState}
          summary={
            onboarding.contractSignedAt
              ? `Signed on ${formatDate(onboarding.contractSignedAt)}`
              : contractState === 'upcoming'
                ? 'Your employment contract and NDA.'
                : null
          }
          title="Sign your contract and NDA"
        >
          {onboarding.contractUrl ? (
            <form onSubmit={(event) => void onSign(event)}>
              <div className="prehire-documents">
                <a className="button button-secondary" href={onboarding.contractUrl} rel="noreferrer" target="_blank">
                  <IconFileText aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                  Employment contract
                  <IconExternalLink aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                </a>
                {onboarding.ndaUrl ? (
                  <a className="button button-secondary" href={onboarding.ndaUrl} rel="noreferrer" target="_blank">
                    <IconFileText aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                    NDA
                    <IconExternalLink aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                  </a>
                ) : null}
              </div>
              <p className="prehire-copy">
                Read both documents. Signing here records your name and the time as your agreement.
              </p>
              <SignatureField
                expectedName={onboarding.candidateName}
                id="contract-signature"
                value={contractName}
                onChange={setContractName}
              />
              <button className="button button-primary" disabled={signing} type="submit">
                <IconSignature aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                {signing ? 'Signing…' : 'Sign contract and NDA'}
              </button>
            </form>
          ) : (
            <p className="prehire-copy" role="status">
              Tethr is preparing your contract from the details you sent. It will appear here — we will
              email you too.
            </p>
          )}
        </Step>

        <Step
          number={4}
          state={finalState}
          summary={
            onboarding.status === 'active'
              ? 'Your full account is ready.'
              : 'Tethr switches on your full account before your first day.'
          }
          title="Get ready for day one"
        >
          <p className="prehire-copy">
            You are all set. Tethr will finish your setup (bank letter, equipment, accounts) and switch on
            your full employee account before {formatDate(onboarding.startDate)}.
          </p>
        </Step>
      </div>

      {onboarding.status === 'active' ? (
        <div className="prehire-hero">
          <p className="prehire-subtitle">Your employee account is active.</p>
          <button
            className="button button-primary"
            type="button"
            onClick={() => {
              void logout().then(() => navigate('/login', { replace: true }));
            }}
          >
            Sign in to your workspace
          </button>
        </div>
      ) : null}
    </PreHireLayout>
  );
};
