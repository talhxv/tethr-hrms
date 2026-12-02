import { useMutation } from '@apollo/client';
import { IconAlertTriangle, IconChevronRight, IconCopy, IconLock, IconPencil, IconPlus } from '@tabler/icons-react';
import { useEffect, useState, type FormEvent } from 'react';

import { useQuery } from '../../../app/apollo-hooks';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import { EmptyState } from '../../../components/empty-state/EmptyState';
import { useTheme } from '../../../providers/theme/useTheme';
import { useAuth } from '../../auth/hooks/useAuth';
import { CLIENTS_QUERY } from '../../clients/graphql/client.operations';
import {
  ONBOARDING_AUTOMATION_SETTINGS_QUERY,
  UPDATE_ONBOARDING_AUTOMATION_SETTINGS_MUTATION,
} from '../../onboarding/graphql/onboarding.operations';

// The API origin the browser already talks to, for showing the callback address.
const apiOrigin = (): string => {
  const graphqlUrl: string = import.meta.env.VITE_GRAPHQL_URL ?? 'http://localhost:3000/graphql';
  try {
    return new URL(graphqlUrl).origin;
  } catch {
    return graphqlUrl.replace(/\/graphql\/?$/, '');
  }
};

type EmployerLink = {
  readonly organizationId: string;
  readonly clientId: string;
  readonly employeeIdCode: string | null;
  readonly nextEmployeeNumber: number | null;
};

type OnboardingAutomationSettings = {
  readonly webhookUrl: string | null;
  readonly clientLinks: readonly EmployerLink[];
  readonly enabled: boolean;
  readonly secretConfigured: boolean;
  readonly callbackPath: string;
  readonly ready: boolean;
};

type SettingsData = { readonly onboardingAutomationSettings: OnboardingAutomationSettings };

type ClientsData = {
  readonly clients: readonly {
    readonly id: string;
    readonly name: string;
    readonly workspaces: readonly { readonly id: string; readonly displayName: string }[];
  }[];
};

type Employer = { readonly organizationId: string; readonly label: string };

type EmployerDraft = {
  readonly organizationId: string;
  readonly clientKey: string;
  readonly prefix: string;
  readonly startAt: string;
};

const PREFIX_PATTERN = /^[A-Z0-9]{2,6}$/;

// What a hire's ID looks like, e.g. TE-PWR-0013.
const sampleId = (prefix: string, startAt: string): string =>
  `TE-${prefix || '···'}-${String(Number.parseInt(startAt, 10) || 1).padStart(4, '0')}`;

const toLinkInput = (link: EmployerLink) => ({
  organizationId: link.organizationId,
  clientId: link.clientId,
  employeeIdCode: link.employeeIdCode,
  nextEmployeeNumber: link.nextEmployeeNumber,
});

/**
 * Connects the onboarding workflow: one switch, the workflow's address, and the
 * employers it makes letters for, each with how its employee IDs are made.
 * Every change saves on its own, so there is no page-wide Save to forget. The
 * shared server key is never shown, only whether it is set.
 */
export const SettingsAutomationsPage = () => {
  const { user } = useAuth();
  const { theme } = useTheme();
  const confirm = useConfirm();
  const canManage = user?.roleKeys.includes('tethrAdmin') === true;
  const { data, loading, error: loadError } = useQuery<SettingsData>(ONBOARDING_AUTOMATION_SETTINGS_QUERY, {
    skip: !canManage,
  });
  const [save, { loading: saving }] = useMutation(UPDATE_ONBOARDING_AUTOMATION_SETTINGS_MUTATION, {
    refetchQueries: [{ query: ONBOARDING_AUTOMATION_SETTINGS_QUERY }],
    awaitRefetchQueries: true,
  });
  const { data: clientsData } = useQuery<ClientsData>(CLIENTS_QUERY, { skip: !canManage });
  const settings = data?.onboardingAutomationSettings ?? null;

  const [addressDraft, setAddressDraft] = useState<string | null>(null);
  const [draft, setDraft] = useState<EmployerDraft | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Every workspace a hire can be employed by: this one and each client's.
  const employers: readonly Employer[] = [
    ...(user ? [{ organizationId: user.organizationId, label: 'Tethr' }] : []),
    ...(clientsData?.clients ?? []).flatMap((client) =>
      client.workspaces
        .filter((workspace) => workspace.id !== user?.organizationId)
        .map((workspace) => ({
          organizationId: workspace.id,
          label:
            client.workspaces.length > 1 || workspace.displayName !== client.name
              ? `${client.name} · ${workspace.displayName}`
              : client.name,
        })),
    ),
  ];
  const labelOf = (organizationId: string): string =>
    employers.find((employer) => employer.organizationId === organizationId)?.label ?? 'Unknown workspace';

  const links = settings?.clientLinks ?? [];
  const addable = employers.filter(
    (employer) => !links.some((link) => link.organizationId === employer.organizationId),
  );
  const webhookUrl = settings?.webhookUrl ?? null;
  const canSwitchOn = Boolean(settings?.secretConfigured && webhookUrl);
  const callbackUrl = `${apiOrigin()}${settings?.callbackPath ?? '/automations/onboarding/callback'}`;

  const persist = async (
    changes: {
      readonly webhookUrl?: string | null;
      readonly enabled?: boolean;
      readonly links?: readonly EmployerLink[];
    },
    message: string,
  ): Promise<boolean> => {
    if (!settings) return false;
    setError(null);
    try {
      await save({
        variables: {
          input: {
            webhookUrl: changes.webhookUrl !== undefined ? changes.webhookUrl : settings.webhookUrl,
            enabled: changes.enabled ?? settings.enabled,
            clientLinks: (changes.links ?? settings.clientLinks).map(toLinkInput),
          },
        },
      });
      setNotice(message);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save.');
      return false;
    }
  };

  const onSaveAddress = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const next = (addressDraft ?? '').trim();
    // Clearing the address also switches automation off: it has nowhere to go.
    const saved = await persist(
      { webhookUrl: next || null, ...(next === '' ? { enabled: false } : {}) },
      next ? 'Workflow address saved.' : 'Workflow address removed.',
    );
    if (saved) setAddressDraft(null);
  };

  const startEdit = (link: EmployerLink): void => {
    setIsNew(false);
    setError(null);
    setDraft({
      organizationId: link.organizationId,
      clientKey: link.clientId,
      prefix: link.employeeIdCode ?? '',
      startAt: link.nextEmployeeNumber ? String(link.nextEmployeeNumber) : '1',
    });
  };

  const startAdd = (): void => {
    setIsNew(true);
    setError(null);
    setDraft({ organizationId: addable[0]?.organizationId ?? '', clientKey: '', prefix: '', startAt: '1' });
  };

  const draftProblem = (value: EmployerDraft): string | null => {
    if (!value.organizationId) return 'Choose an employer.';
    if (!PREFIX_PATTERN.test(value.prefix)) return 'The ID prefix is 2 to 6 letters or digits, like PWR.';
    if (!(Number.parseInt(value.startAt, 10) >= 1)) return 'Start at a number from 1 up.';
    if (
      links.some(
        (link) =>
          link.organizationId !== value.organizationId &&
          (link.employeeIdCode ?? '').toUpperCase() === value.prefix,
      )
    ) {
      return `${value.prefix} is already used by another employer.`;
    }
    return null;
  };

  const onSaveEmployer = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!draft) return;
    const problem = draftProblem(draft);
    if (problem) {
      setError(problem);
      return;
    }
    const updated: EmployerLink = {
      organizationId: draft.organizationId,
      clientId: draft.clientKey.trim(),
      employeeIdCode: draft.prefix,
      nextEmployeeNumber: Number.parseInt(draft.startAt, 10),
    };
    const next = [...links.filter((link) => link.organizationId !== draft.organizationId), updated];
    if (await persist({ links: next }, `${labelOf(draft.organizationId)} saved.`)) setDraft(null);
  };

  const onRemoveEmployer = async (organizationId: string): Promise<void> => {
    const confirmed = await confirm({
      title: `Remove ${labelOf(organizationId)}?`,
      body: 'Its hires will be stopped before any letters are made, until you add it again.',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!confirmed) return;
    const next = links.filter((link) => link.organizationId !== organizationId);
    if (await persist({ links: next }, `${labelOf(organizationId)} removed.`)) setDraft(null);
  };

  const onCopyCallback = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy. Select the address and copy it by hand.');
    }
  };

  const renderEditor = (value: EmployerDraft) => (
    <form className="automation-editor" onSubmit={(event) => void onSaveEmployer(event)}>
      {isNew ? (
        <div className="field">
          <label htmlFor="automation-employer">Employer</label>
          <select
            id="automation-employer"
            name="automation-employer"
            value={value.organizationId}
            onChange={(event) => setDraft({ ...value, organizationId: event.target.value })}
          >
            {addable.map((employer) => (
              <option key={employer.organizationId} value={employer.organizationId}>
                {employer.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="automation-editor-fields">
        <div className="field">
          <label htmlFor="automation-prefix">ID prefix</label>
          <input
            autoCapitalize="characters"
            autoComplete="off"
            id="automation-prefix"
            maxLength={6}
            name="automation-prefix"
            placeholder="PWR"
            spellCheck={false}
            value={value.prefix}
            onChange={(event) =>
              setDraft({ ...value, prefix: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })
            }
          />
        </div>
        <div className="field">
          <label htmlFor="automation-start">Start at</label>
          <input
            autoComplete="off"
            id="automation-start"
            inputMode="numeric"
            name="automation-start"
            spellCheck={false}
            value={value.startAt}
            onChange={(event) => setDraft({ ...value, startAt: event.target.value.replace(/\D/g, '') })}
          />
        </div>
        <div className="field automation-editor-wide">
          <label htmlFor="automation-client-key">Client key</label>
          <input
            autoComplete="off"
            id="automation-client-key"
            name="automation-client-key"
            placeholder="From the workflow team"
            spellCheck={false}
            value={value.clientKey}
            onChange={(event) => setDraft({ ...value, clientKey: event.target.value })}
          />
        </div>
      </div>
      <p className="automation-preview">
        New hires get <code>{sampleId(value.prefix, value.startAt)}</code>, then the next number up.
      </p>
      <div className="automation-editor-actions">
        <button className="button button-primary" disabled={saving} type="submit">
          {saving ? 'Saving…' : isNew ? 'Add employer' : 'Save'}
        </button>
        <button className="button button-secondary" type="button" onClick={() => setDraft(null)}>
          Cancel
        </button>
        {!isNew ? (
          <button
            className="button button-secondary automation-editor-remove"
            disabled={saving}
            type="button"
            onClick={() => void onRemoveEmployer(value.organizationId)}
          >
            Remove
          </button>
        ) : null}
      </div>
    </form>
  );

  return (
    <main className="page-frame page-frame-single">
      <div className="employees-content automation-page">
        <header className="page-header">
          <div>
            <h2 className="page-title">Automations</h2>
            <p className="page-subtitle">
              Let the onboarding workflow draft offer letters and make contracts and bank letters for
              new hires.
            </p>
          </div>
        </header>

        {error ? (
          <p className="auth-error" role="alert">
            {error}
          </p>
        ) : null}
        <p aria-live="polite" className="form-success automation-notice" role="status">
          {notice ?? ''}
        </p>

        {!canManage ? (
          <EmptyState
            description="Only a Tethr administrator can connect automations."
            icon={IconLock}
            title="Admins only"
          />
        ) : loadError && !settings ? (
          <EmptyState
            description="The server did not answer the request for these settings. If the API was just updated, redeploy it and reload this page."
            icon={IconAlertTriangle}
            title="Could not load automations"
          />
        ) : loading || !settings ? (
          <p className="page-subtitle">Loading…</p>
        ) : (
          <>
            <section aria-labelledby="automation-workflow-title" className="table-shell automation-card">
              <div className="automation-card-head">
                <div>
                  <h3 className="automation-card-title" id="automation-workflow-title">
                    Onboarding workflow
                  </h3>
                  <p className="automation-card-hint">
                    {settings.ready
                      ? 'On. HR runs each onboarding step from a hire’s page.'
                      : canSwitchOn
                        ? 'Off. Switch it on once the workflow team is ready.'
                        : !settings.secretConfigured
                          ? 'Waiting for the server key. Whoever runs the API adds it.'
                          : 'Add the workflow address below to switch it on.'}
                  </p>
                </div>
                <div className="automation-switch-row">
                  <button
                    aria-checked={settings.enabled}
                    aria-label="Run the onboarding workflow"
                    className="switch"
                    disabled={saving || (!settings.enabled && !canSwitchOn)}
                    role="switch"
                    type="button"
                    onClick={() =>
                      void persist(
                        { enabled: !settings.enabled },
                        settings.enabled ? 'Automation switched off.' : 'Automation switched on.',
                      )
                    }
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>
              </div>

              <div className="automation-row">
                <span className="automation-row-label">Workflow address</span>
                {addressDraft === null && webhookUrl ? (
                  <div className="automation-row-value">
                    <span className="automation-url" title={webhookUrl}>
                      {webhookUrl}
                    </span>
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => setAddressDraft(webhookUrl)}
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <form className="automation-row-value" onSubmit={(event) => void onSaveAddress(event)}>
                    <input
                      aria-label="Workflow address"
                      autoComplete="off"
                      inputMode="url"
                      name="workflow-address"
                      placeholder="Paste the address from the workflow team"
                      spellCheck={false}
                      type="url"
                      value={addressDraft ?? ''}
                      onChange={(event) => setAddressDraft(event.target.value)}
                    />
                    <button className="button button-primary" disabled={saving} type="submit">
                      Save
                    </button>
                    {webhookUrl ? (
                      <button
                        className="button button-secondary"
                        type="button"
                        onClick={() => setAddressDraft(null)}
                      >
                        Cancel
                      </button>
                    ) : null}
                  </form>
                )}
              </div>

              <details className="automation-details">
                <summary>
                  <IconChevronRight
                    aria-hidden="true"
                    className="automation-details-chevron"
                    size={theme.icon.size.sm}
                    stroke={theme.icon.stroke.sm}
                  />
                  Details for the workflow team
                </summary>
                <div className="automation-details-body">
                  <p className="automation-card-hint">
                    When a step finishes, the workflow reports back to this address, signed with the
                    server key.
                  </p>
                  <div className="automation-row-value">
                    <code className="automation-url">{callbackUrl}</code>
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => void onCopyCallback()}
                    >
                      <IconCopy aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              </details>
            </section>

            <section aria-labelledby="automation-employers-title" className="table-shell automation-card">
              <div className="automation-card-head">
                <div>
                  <h3 className="automation-card-title" id="automation-employers-title">
                    Employers
                  </h3>
                  <p className="automation-card-hint">
                    Who new hires work for. Each employer gets its own employee ID series.
                  </p>
                </div>
                {addable.length > 0 && !(draft && isNew) ? (
                  <button className="button button-secondary automation-add" type="button" onClick={startAdd}>
                    <IconPlus aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                    Add employer
                  </button>
                ) : null}
              </div>

              {draft && isNew ? <div className="automation-employer">{renderEditor(draft)}</div> : null}

              {links.length === 0 && !(draft && isNew) ? (
                <p className="automation-empty">
                  No employers yet. Add the companies your hires work for, starting with Tethr.
                </p>
              ) : null}

              {links.map((link) => (
                <div className="automation-employer" key={link.organizationId}>
                  {draft && !isNew && draft.organizationId === link.organizationId ? (
                    <>
                      <span className="automation-employer-name">{labelOf(link.organizationId)}</span>
                      {renderEditor(draft)}
                    </>
                  ) : (
                    <div className="automation-employer-summary">
                      <div className="automation-employer-text">
                        <span className="automation-employer-name">{labelOf(link.organizationId)}</span>
                        <span className="automation-employer-meta">
                          {link.employeeIdCode ? (
                            <>
                              IDs from{' '}
                              <code>{sampleId(link.employeeIdCode, String(link.nextEmployeeNumber ?? 1))}</code>
                            </>
                          ) : (
                            <span className="automation-warning">No ID prefix yet</span>
                          )}
                          <span aria-hidden="true"> · </span>
                          {link.clientId ? (
                            <>Client key {link.clientId}</>
                          ) : (
                            <span className="automation-warning">No client key yet</span>
                          )}
                        </span>
                      </div>
                      <button
                        aria-label={`Edit ${labelOf(link.organizationId)}`}
                        className="icon-button"
                        type="button"
                        onClick={() => startEdit(link)}
                      >
                        <IconPencil aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </section>
          </>
        )}
      </div>
    </main>
  );
};
