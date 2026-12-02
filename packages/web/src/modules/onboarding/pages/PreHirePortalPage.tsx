import { useMutation } from '@apollo/client';
import { formatDate } from '@hrms/shared';
import {
  IconArrowRight,
  IconCheck,
  IconCircle,
  IconClock,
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
import { ObjectiveMarker } from '../components/ObjectiveMarker';
import { PreHireIntro, introSeen } from '../components/PreHireIntro';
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
const HR_EMAIL = 'hr@tethrhq.com';

type StepState = 'done' | 'current' | 'upcoming';

// Where the hire is: whose move it is, and what the next-step card shows.
type Stage = 'offer' | 'form' | 'preparing' | 'sign' | 'ready' | 'active';

const STEP_NAMES = ['Accept your offer', 'Fill in your details', 'Sign your contract and NDA', 'Ready for day one'] as const;
const STEP_SHORT = ['Offer', 'Details', 'Contract', 'Day one'] as const;

const stageOf = (onboarding: PreHireOnboarding): Stage => {
  if (onboarding.status === 'active') return 'active';
  if (onboarding.status !== 'accepted') return 'offer';
  if (!onboarding.formSubmittedAt) return 'form';
  if (!onboarding.contractSignedAt) return onboarding.contractUrl ? 'sign' : 'preparing';
  return 'ready';
};

const doneCount: Record<Stage, number> = { offer: 0, form: 1, preparing: 2, sign: 2, ready: 3, active: 4 };
const waitingStages: ReadonlySet<Stage> = new Set<Stage>(['preparing', 'ready']);

// Dates arrive as YYYY-MM-DD; read them as local calendar days.
const localDay = (value: string): Date => {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
};

const daysUntil = (value: string): number => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((localDay(value).getTime() - today.getTime()) / 86_400_000);
};

const countdownLabel = (days: number): string => {
  if (days > 1) return `In ${days} days`;
  if (days === 1) return 'Tomorrow';
  if (days === 0) return 'Today';
  return 'Started';
};

const longDate = (value: string): string =>
  localDay(value).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const shortDate = (value: string): string =>
  new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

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
  <div className="field portal-signature">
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

const Eyebrow = ({ tone, children }: { readonly tone: 'waiting' | 'done'; readonly children: ReactNode }) => (
  <span className={`portal-eyebrow is-${tone}`}>{children}</span>
);

/**
 * The pre-hire portal: the dashboard a new hire sees before they are fully
 * onboarded. One next step at a time, what Tethr is doing while it is not
 * their turn, and their documents and offer at the side. The first visit
 * opens with a short welcome intro.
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
  const [showIntro, setShowIntro] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);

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

  // The intro plays once per hire on this device, and only while onboarding is open.
  useEffect(() => {
    if (onboarding === null || showIntro !== null) return;
    const open = onboarding.status === 'invited' || onboarding.status === 'accepted';
    setShowIntro(open && !introSeen(onboarding.id));
  }, [onboarding, showIntro]);

  if (loading) {
    return (
      <PreHireLayout employerName={null}>
        <p className="page-subtitle">Loading your onboarding…</p>
      </PreHireLayout>
    );
  }
  // Activation swaps the pre-hire role for the employee role, so this session
  // can no longer read its onboarding: that is the "account is ready" moment.
  // (A switched-off pre-hire is signed out instead, so it never lands here.)
  const switchedOn = error?.graphQLErrors.some((cause) => cause.extensions?.code === 'FORBIDDEN') ?? false;
  if (switchedOn) {
    return (
      <PreHireLayout employerName={null}>
        <div className="portal">
          <article className="portal-card portal-next is-finished">
            <div className="portal-finished">
              <span className="portal-finished-check" aria-hidden="true">
                <IconCheck size={theme.icon.size.lg} stroke={theme.icon.stroke.lg} />
              </span>
              <h1 className="portal-next-title">Your employee account is ready</h1>
              <p className="portal-copy">
                Sign in again to open your workspace: leave, attendance, payslips and your profile.
              </p>
              <button
                className="button button-primary"
                type="button"
                onClick={() => {
                  void logout().then(() => navigate('/login', { replace: true }));
                }}
              >
                Open your workspace
                <IconArrowRight aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
              </button>
            </div>
          </article>
        </div>
      </PreHireLayout>
    );
  }
  if (error || onboarding === null) {
    return (
      <PreHireLayout employerName={null}>
        <p className="auth-error" role="alert">
          {error?.message ?? 'We could not find your onboarding.'} Email <a href={`mailto:${HR_EMAIL}`}>{HR_EMAIL}</a>{' '}
          if this keeps happening.
        </p>
      </PreHireLayout>
    );
  }

  const firstName = onboarding.candidateName.split(' ')[0] ?? onboarding.candidateName;

  if (onboarding.status === 'declined' || onboarding.status === 'deactivated') {
    return (
      <PreHireLayout employerName={onboarding.employerName}>
        <section className="portal-welcome">
          <div>
            <h1 className="portal-title">This onboarding is closed</h1>
            <p className="portal-lede">
              {onboarding.status === 'declined'
                ? 'You declined the offer. Thank you for letting us know.'
                : 'Tethr has closed this onboarding.'}{' '}
              Questions? Email <a href={`mailto:${HR_EMAIL}`}>{HR_EMAIL}</a>.
            </p>
          </div>
        </section>
      </PreHireLayout>
    );
  }

  const stage = stageOf(onboarding);
  const done = doneCount[stage];
  const isWaiting = waitingStages.has(stage);
  const expired = offerExpired(onboarding);
  const days = daysUntil(onboarding.startDate);
  const start = localDay(onboarding.startDate);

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

  const copyEmail = (): void => {
    navigator.clipboard
      .writeText(HR_EMAIL)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => undefined);
  };

  const fileIcon = <IconFileText aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />;
  const externalIcon = (
    <IconExternalLink aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
  );
  const clockIcon = <IconClock aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />;
  const signIcon = <IconSignature aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />;
  const arrowIcon = <IconArrowRight aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />;

  const nextCard = (): ReactNode => {
    switch (stage) {
      case 'offer':
        return (
          <>
            <ObjectiveMarker />
            <h2 className="portal-next-title">Review and accept your offer</h2>
            <p className="portal-meta">
              {clockIcon}
              {expired
                ? `This offer expired on ${formatDate(onboarding.offerValidUntil)}.`
                : `Please answer by ${formatDate(onboarding.offerValidUntil)}.`}
            </p>
            <dl className="portal-terms">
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
                <dt>Monthly salary</dt>
                <dd className="prehire-number">{monthlyPay(onboarding)}</dd>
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
            {expired ? (
              <p className="auth-error" role="alert">
                Email <a href={`mailto:${HR_EMAIL}`}>{HR_EMAIL}</a> if you would still like to accept it.
              </p>
            ) : (
              <>
                <SignatureField
                  expectedName={onboarding.candidateName}
                  id="offer-signature"
                  value={offerName}
                  onChange={setOfferName}
                />
                <div className="portal-actions">
                  <button
                    className="button button-primary"
                    disabled={responding}
                    type="button"
                    onClick={() => void onRespond(true)}
                  >
                    {signIcon}
                    {responding ? 'Saving…' : 'Accept offer'}
                  </button>
                  <button
                    className="button button-secondary"
                    disabled={responding}
                    type="button"
                    onClick={() => void onRespond(false)}
                  >
                    Decline
                  </button>
                </div>
              </>
            )}
          </>
        );
      case 'form':
        return (
          <>
            <ObjectiveMarker />
            <h2 className="portal-next-title">Fill in your details</h2>
            <p className="portal-copy">
              We need these to make your contract and set up your salary. It takes about ten minutes; have these
              ready before you start.
            </p>
            <ul className="portal-form-parts" aria-label="Have these ready">
              {['Personal details', 'CNIC', 'Bank account', 'Emergency contact'].map((part) => (
                <li key={part}>
                  <IconCircle aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                  {part}
                </li>
              ))}
            </ul>
            {onboarding.hasEmployeeRecord ? (
              <Link className="button button-primary" to="/welcome/form">
                Open the form
                {arrowIcon}
              </Link>
            ) : (
              <p className="portal-copy" role="status">
                Setting up your employee record… this takes a few seconds.
              </p>
            )}
          </>
        );
      case 'preparing':
        return (
          <>
            <Eyebrow tone="waiting">
              {clockIcon}
              With Tethr now
            </Eyebrow>
            <h2 className="portal-next-title">We are making your contract</h2>
            <p className="portal-copy">
              Thanks for sending your details. HR is preparing your contract and NDA from them. We will email you when
              they are ready to sign, and they will appear here.
            </p>
            {onboarding.formSubmittedAt ? (
              <p className="portal-meta">Details sent {shortDate(onboarding.formSubmittedAt)}. Nothing to do for now.</p>
            ) : null}
          </>
        );
      case 'sign':
        return (
          <form className="portal-sign" onSubmit={(event) => void onSign(event)}>
            <ObjectiveMarker />
            <h2 className="portal-next-title">Sign your contract and NDA</h2>
            <p className="portal-copy">
              Read both documents. Signing here records your name and the time as your agreement.
            </p>
            <div className="portal-actions">
              {onboarding.contractUrl ? (
                <a className="button button-secondary" href={onboarding.contractUrl} rel="noreferrer" target="_blank">
                  {fileIcon}
                  Employment contract
                  {externalIcon}
                </a>
              ) : null}
              {onboarding.ndaUrl ? (
                <a className="button button-secondary" href={onboarding.ndaUrl} rel="noreferrer" target="_blank">
                  {fileIcon}
                  NDA
                  {externalIcon}
                </a>
              ) : null}
            </div>
            <SignatureField
              expectedName={onboarding.candidateName}
              id="contract-signature"
              value={contractName}
              onChange={setContractName}
            />
            <button className="button button-primary" disabled={signing} type="submit">
              {signIcon}
              {signing ? 'Signing…' : 'Sign contract and NDA'}
            </button>
          </form>
        );
      case 'ready':
        return (
          <>
            <Eyebrow tone="done">
              <IconCheck aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.md} />
              All done on your side
            </Eyebrow>
            <h2 className="portal-next-title">
              You are ready for {start.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}
            </h2>
            <p className="portal-copy">
              Tethr is finishing your setup: your salary account letter, your equipment and your work accounts. Your
              full employee account switches on before your first day, and we will email you when it does.
            </p>
            {onboarding.contractSignedAt ? (
              <p className="portal-meta">Contract signed {shortDate(onboarding.contractSignedAt)}</p>
            ) : null}
          </>
        );
      case 'active':
        return (
          <div className="portal-finished">
            <span className="portal-finished-check" aria-hidden="true">
              <IconCheck size={theme.icon.size.lg} stroke={theme.icon.stroke.lg} />
            </span>
            <h2 className="portal-next-title">Your employee account is ready</h2>
            <p className="portal-copy">
              Sign in again to open your workspace: leave, attendance, payslips and your profile.
            </p>
            <button
              className="button button-primary"
              type="button"
              onClick={() => {
                void logout().then(() => navigate('/login', { replace: true }));
              }}
            >
              Open your workspace
              {arrowIcon}
            </button>
          </div>
        );
    }
    return null;
  };

  const stepDates: readonly (string | null)[] = [
    onboarding.respondedAt ? `Accepted ${shortDate(onboarding.respondedAt)}` : null,
    onboarding.formSubmittedAt ? `Sent ${shortDate(onboarding.formSubmittedAt)}` : null,
    onboarding.contractSignedAt ? `Signed ${shortDate(onboarding.contractSignedAt)}` : null,
    onboarding.activatedAt ? `Active ${shortDate(onboarding.activatedAt)}` : null,
  ];

  const stepState = (position: number): StepState =>
    position < done ? 'done' : position === done ? 'current' : 'upcoming';

  const signedState = onboarding.contractSignedAt
    ? `Signed ${shortDate(onboarding.contractSignedAt)}`
    : 'Ready to sign';
  const documents = [
    {
      name: 'Employment contract',
      url: onboarding.contractUrl,
      state: signedState,
      pending: 'Comes after your details',
    },
    {
      name: 'NDA',
      url: onboarding.ndaUrl,
      state: signedState,
      pending: onboarding.contractUrl ? 'Part of your contract' : 'Comes with your contract',
    },
  ];

  return (
    <>
      {showIntro ? (
        <PreHireIntro
          caseId={onboarding.id}
          employerName={onboarding.employerName}
          firstName={firstName}
          jobTitle={onboarding.jobTitle}
          nextStep={{ name: STEP_NAMES[Math.min(done, 3)] ?? STEP_NAMES[0], number: Math.min(done, 3) + 1 }}
          startDateLabel={longDate(onboarding.startDate)}
          onDone={() => setShowIntro(false)}
        />
      ) : null}
      <PreHireLayout employerName={onboarding.employerName}>
        <div className={`portal${showIntro ? ' is-behind-intro' : ''}`}>
          <section className="portal-welcome">
            <div>
              <h1 className="portal-title">Welcome, {firstName}</h1>
              <p className="portal-lede">
                {onboarding.jobTitle} at {onboarding.employerName}. A few steps here and you are ready for your first
                day.
              </p>
            </div>
            <div className="portal-first-day" aria-label="Your first day">
              <div className="portal-calendar" aria-hidden="true">
                <span>{start.toLocaleDateString('en-GB', { month: 'short' })}</span>
                <strong>{start.getDate()}</strong>
              </div>
              <div>
                <div className="portal-caption">Your first day</div>
                <div className="portal-first-day-date">{longDate(onboarding.startDate)}</div>
                <div className="portal-first-day-count">{countdownLabel(days)}</div>
              </div>
            </div>
          </section>

          <section className="portal-progress" aria-label="Your progress">
            <div className="portal-progress-head">
              <span className="portal-progress-title">Your onboarding</span>
              <span>{done} of 4 done</span>
            </div>
            <ol className="portal-track">
              {STEP_NAMES.map((name, position) => {
                const state = stepState(position);
                return (
                  <li
                    aria-current={state === 'current' ? 'step' : undefined}
                    className={`is-${state}${state === 'current' && isWaiting ? ' is-waiting' : ''}`}
                    key={name}
                  >
                    <span className="portal-bar" />
                    <span className="portal-track-label">
                      {state === 'done' ? (
                        <IconCheck aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.md} />
                      ) : null}
                      <span className="portal-label-long">{name}</span>
                      <span className="portal-label-short">{STEP_SHORT[position]}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>

          {actionError ? (
            <p className="auth-error" role="alert">
              {actionError}
            </p>
          ) : null}

          <div className="portal-grid">
            <div className="portal-column">
              <article
                className={`portal-card portal-next${isWaiting ? ' is-waiting' : ''}${stage === 'active' ? ' is-finished' : ''}`}
                key={stage}
              >
                {nextCard()}
              </article>

              <section className="portal-card" aria-labelledby="portal-steps-title">
                <h2 className="portal-caption" id="portal-steps-title">
                  All steps
                </h2>
                <ol className="portal-steps">
                  {STEP_NAMES.map((name, position) => {
                    const state = stepState(position);
                    return (
                      <li className={`is-${state}`} key={name}>
                        <span className="portal-step-dot" aria-hidden="true">
                          {state === 'done' ? (
                            <IconCheck size={theme.icon.size.sm} stroke={theme.icon.stroke.lg} />
                          ) : (
                            position + 1
                          )}
                        </span>
                        <span className="portal-step-name">
                          {name}
                          {state === 'current' && stage !== 'active' ? (
                            <span className="portal-step-owner">{isWaiting ? 'Tethr is on it' : 'Your turn'}</span>
                          ) : null}
                        </span>
                        <span className="portal-step-when">{state === 'done' ? stepDates[position] : null}</span>
                      </li>
                    );
                  })}
                </ol>
              </section>
            </div>

            <aside className="portal-column">
              <section className="portal-card" aria-labelledby="portal-docs-title">
                <h2 className="portal-caption" id="portal-docs-title">
                  Your documents
                </h2>
                <ul className="portal-docs">
                  {documents.map((document) => {
                    const body = (
                      <>
                        <span className="portal-doc-icon">{fileIcon}</span>
                        <span className="portal-doc-text">
                          <span className="portal-doc-name">{document.name}</span>
                          <span className="portal-doc-state">{document.url ? document.state : document.pending}</span>
                        </span>
                        {document.url ? externalIcon : null}
                      </>
                    );
                    return (
                      <li className={document.url ? 'is-ready' : 'is-pending'} key={document.name}>
                        {document.url ? (
                          <a href={document.url} rel="noreferrer" target="_blank">
                            {body}
                          </a>
                        ) : (
                          <div>{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section className="portal-card" aria-labelledby="portal-offer-title">
                <h2 className="portal-caption" id="portal-offer-title">
                  Your offer
                </h2>
                <dl className="portal-facts">
                  <dt>Role</dt>
                  <dd>{onboarding.jobTitle}</dd>
                  <dt>Engagement</dt>
                  <dd>{basisLabels[onboarding.employmentBasis]}</dd>
                  <dt>Monthly salary</dt>
                  <dd className="prehire-number">{monthlyPay(onboarding)}</dd>
                  <dt>Probation</dt>
                  <dd>{daysLabel(onboarding.probationDays)}</dd>
                  <dt>Notice period</dt>
                  <dd>{daysLabel(onboarding.noticePeriodDays)}</dd>
                </dl>
              </section>

              <section className="portal-card" aria-labelledby="portal-help-title">
                <h2 className="portal-caption" id="portal-help-title">
                  Questions?
                </h2>
                <p className="portal-copy portal-small">The Tethr HR team is happy to help with anything here.</p>
                <div className="portal-email">
                  <span className="portal-email-address">{HR_EMAIL}</span>
                  <button className="link-button" type="button" onClick={copyEmail}>
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                {stage !== 'active' ? (
                  <button className="link-button portal-replay" type="button" onClick={() => setShowIntro(true)}>
                    Replay the welcome
                  </button>
                ) : null}
              </section>
            </aside>
          </div>
        </div>
      </PreHireLayout>
    </>
  );
};
