import { useMutation } from '@apollo/client';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { useQuery } from '../../../app/apollo-hooks';
import {
  ACCEPT_PRE_HIRE_INVITE_MUTATION,
  PRE_HIRE_INVITE_QUERY,
} from '../../auth/graphql/auth.operations';
import { useAuth } from '../../auth/hooks/useAuth';
import type { AuthSession } from '../../auth/states/authState';
import { errorMessage } from '../onboarding.shared';

type InviteData = {
  readonly preHireInvite: {
    readonly candidateName: string;
    readonly employerName: string;
    readonly email: string;
    readonly alreadySetUp: boolean;
  };
};

const MIN_PASSWORD_LENGTH = 10;

/**
 * Where the offer email lands. The link is the credential: the new hire sees
 * who the offer is from, chooses a password, and is signed straight into
 * their onboarding portal.
 */
export const PreHireInvitePage = () => {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { establishSession } = useAuth();
  const { data, loading, error } = useQuery<InviteData>(PRE_HIRE_INVITE_QUERY, {
    variables: { token },
    skip: token.length === 0,
    fetchPolicy: 'network-only',
  });
  const [acceptInvite, { loading: saving }] = useMutation<{
    readonly acceptPreHireInvite: AuthSession;
  }>(ACCEPT_PRE_HIRE_INVITE_MUTATION);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const invite = data?.preHireInvite ?? null;

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setFormError(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setFormError(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirmPassword) {
      setFormError('The two passwords do not match.');
      return;
    }
    try {
      const result = await acceptInvite({ variables: { input: { token, password } } });
      const session = result.data?.acceptPreHireInvite;
      if (!session) throw new Error('Could not set up your login.');
      establishSession(session);
      navigate('/welcome', { replace: true });
    } catch (cause) {
      setFormError(errorMessage(cause, 'Could not set up your login.'));
    }
  };

  const brand = (
    <div className="brand-lockup" style={{ marginBottom: 'var(--hrms-space-5)' }}>
      <div className="brand-mark" aria-hidden="true">
        T
      </div>
      <div className="brand-name">Tethr</div>
    </div>
  );

  if (loading) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          {brand}
          <p className="auth-subtitle">Opening your invite…</p>
        </div>
      </div>
    );
  }

  if (error || invite === null) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          {brand}
          <h1 className="auth-title">This link no longer works</h1>
          <p className="auth-subtitle">
            {error?.message ?? 'Invite links expire for security.'} Email{' '}
            <a href="mailto:hr@tethrhq.com">hr@tethrhq.com</a> and we will send you a new one.
          </p>
        </div>
      </div>
    );
  }

  if (invite.alreadySetUp) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          {brand}
          <h1 className="auth-title">You are already set up</h1>
          <p className="auth-subtitle">Sign in with {invite.email} and the password you chose.</p>
          <Link className="button button-primary button-full" to="/login">
            Go to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={(event) => void onSubmit(event)}>
        {brand}
        <h1 className="auth-title">Welcome, {invite.candidateName.split(' ')[0]}</h1>
        <p className="auth-subtitle">
          {invite.employerName} has sent you an offer through Tethr. Choose a password to open your
          onboarding portal.
        </p>
        {formError ? (
          <p className="auth-error" role="alert">
            {formError}
          </p>
        ) : null}
        <div className="field">
          <label htmlFor="invite-email">Email</label>
          <input
            autoComplete="username"
            id="invite-email"
            name="email"
            readOnly
            spellCheck={false}
            type="email"
            value={invite.email}
          />
        </div>
        <div className="field">
          <label htmlFor="invite-password">Password</label>
          <input
            autoComplete="new-password"
            id="invite-password"
            minLength={MIN_PASSWORD_LENGTH}
            name="password"
            required
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <p className="field-hint">At least {MIN_PASSWORD_LENGTH} characters.</p>
        </div>
        <div className="field">
          <label htmlFor="invite-password-confirm">Confirm password</label>
          <input
            autoComplete="new-password"
            id="invite-password-confirm"
            name="confirmPassword"
            required
            type="password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </div>
        <button className="button button-primary button-full" disabled={saving} type="submit">
          {saving ? 'Setting up…' : 'Open my onboarding'}
        </button>
      </form>
    </div>
  );
};
