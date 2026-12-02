import { useMutation } from '@apollo/client';
import { IconCopy, IconLock, IconX } from '@tabler/icons-react';
import { useEffect, useState, type FormEvent } from 'react';

import { useQuery } from '../../../app/apollo-hooks';
import { StatusChip } from '../../../components/chip/StatusChip';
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

type ClientLink = {
  readonly organizationId: string;
  readonly clientId: string;
  readonly employeeIdCode: string | null;
  readonly nextEmployeeNumber: number | null;
};

type SeriesDraft = { readonly code: string; readonly next: string };

type OnboardingAutomationSettings = {
  readonly webhookUrl: string | null;
  readonly clientLinks: readonly ClientLink[];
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

type EmployerRow = { readonly organizationId: string; readonly label: string };

const linksToMap = (links: readonly ClientLink[]): Record<string, string> =>
  Object.fromEntries(links.map((link) => [link.organizationId, link.clientId]));

const linksToSeries = (links: readonly ClientLink[]): Record<string, SeriesDraft> =>
  Object.fromEntries(
    links
      .filter((link) => link.employeeIdCode)
      .map((link) => [
        link.organizationId,
        { code: link.employeeIdCode ?? '', next: String(link.nextEmployeeNumber ?? 1) },
      ]),
  );

const sameSeries = (left: SeriesDraft | undefined, right: SeriesDraft | undefined): boolean =>
  (left?.code ?? '').trim().toUpperCase() === (right?.code ?? '').trim().toUpperCase() &&
  ((left?.code ?? '').trim() === '' || (left?.next ?? '1').trim() === (right?.next ?? '1').trim());

/**
 * Wires the workspace to the onboarding workflow (n8n): the webhook "Run
 * automation" posts to, an on/off switch, and the callback address the
 * workflow reports back to. The shared secret lives on the server only — this
 * page shows whether it is set, never its value.
 */
export const SettingsAutomationsPage = () => {
  const { user } = useAuth();
  const { theme } = useTheme();
  const canManage = user?.roleKeys.includes('tethrAdmin') === true;
  const { data, loading } = useQuery<SettingsData>(ONBOARDING_AUTOMATION_SETTINGS_QUERY, {
    skip: !canManage,
  });
  const [save, { loading: saving }] = useMutation(UPDATE_ONBOARDING_AUTOMATION_SETTINGS_MUTATION, {
    refetchQueries: [{ query: ONBOARDING_AUTOMATION_SETTINGS_QUERY }],
  });
  const { data: clientsData } = useQuery<ClientsData>(CLIENTS_QUERY, { skip: !canManage });
  const settings = data?.onboardingAutomationSettings ?? null;
  const [webhookUrl, setWebhookUrl] = useState('');
  const [clientIds, setClientIds] = useState<Record<string, string>>({});
  const [series, setSeries] = useState<Record<string, SeriesDraft>>({});
  // Which employers have a row. Starts with the ones already set up; the
  // others are added from the list below the table, so a long list of
  // workspaces does not bury the few that matter.
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!settings) return;
    setWebhookUrl(settings.webhookUrl ?? '');
    setEnabled(settings.enabled);
    setClientIds(linksToMap(settings.clientLinks));
    setSeries(linksToSeries(settings.clientLinks));
    setShown(Object.fromEntries(settings.clientLinks.map((link) => [link.organizationId, true])));
  }, [settings]);

  // Every workspace a hire can be employed by: this one (internal hires) and
  // each client's workspaces.
  const employers: readonly EmployerRow[] = [
    ...(user ? [{ organizationId: user.organizationId, label: 'This workspace (internal hires)' }] : []),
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
  const visibleEmployers = employers.filter((employer) => shown[employer.organizationId]);
  const addableEmployers = employers.filter((employer) => !shown[employer.organizationId]);
  // Taking an employer off the list clears its values, so saving removes them.
  const removeEmployer = (organizationId: string): void => {
    setShown((current) => ({ ...current, [organizationId]: false }));
    setClientIds((current) => ({ ...current, [organizationId]: '' }));
    setSeries((current) => {
      const { [organizationId]: _removed, ...rest } = current;
      return rest;
    });
  };
  const savedClientIds = settings ? linksToMap(settings.clientLinks) : {};
  const savedSeries = settings ? linksToSeries(settings.clientLinks) : {};
  const clientIdsChanged = employers.some(
    (employer) =>
      (clientIds[employer.organizationId] ?? '').trim() !== (savedClientIds[employer.organizationId] ?? '') ||
      !sameSeries(series[employer.organizationId], savedSeries[employer.organizationId]),
  );

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const callbackUrl = `${apiOrigin()}${settings?.callbackPath ?? '/automations/onboarding/callback'}`;
  const dirty =
    settings !== null &&
    (webhookUrl.trim() !== (settings.webhookUrl ?? '') || enabled !== settings.enabled || clientIdsChanged);

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    try {
      await save({
        variables: {
          input: {
            webhookUrl: webhookUrl.trim() || null,
            enabled,
            clientLinks: employers
              .map((employer) => {
                const draft = series[employer.organizationId];
                const code = (draft?.code ?? '').trim();
                return {
                  organizationId: employer.organizationId,
                  clientId: (clientIds[employer.organizationId] ?? '').trim(),
                  employeeIdCode: code === '' ? null : code,
                  nextEmployeeNumber: code === '' ? null : Number.parseInt(draft?.next ?? '1', 10) || 1,
                };
              })
              .filter((link) => link.clientId !== '' || link.employeeIdCode !== null),
          },
        },
      });
      setNotice('Automation settings saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the automation settings.');
    }
  };

  const onCopyCallback = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setNotice('Callback address copied.');
    } catch {
      setError('Could not copy — select the address and copy it by hand.');
    }
  };

  return (
    <main className="page-frame page-frame-single">
      <div className="employees-content">
        <header className="page-header">
          <div>
            <h2 className="page-title">Automations</h2>
            <p className="page-subtitle">
              Connect the onboarding workflow that drafts offer letters in Gmail and makes
              contracts and salary account letters in Google Drive.
            </p>
          </div>
        </header>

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

        {!canManage ? (
          <EmptyState
            description="Only a Tethr administrator can connect automations."
            icon={IconLock}
            title="Admins only"
          />
        ) : (
          <section
            aria-labelledby="onboarding-automation-title"
            className="table-shell settings-section-narrow"
          >
            <div className="table-title-row">
              <div className="table-title" id="onboarding-automation-title">
                Onboarding workflow
              </div>
              {settings ? (
                <StatusChip
                  color={settings.ready ? 'green' : 'gray'}
                  label={settings.ready ? 'Connected' : 'Not running'}
                />
              ) : null}
            </div>
            <form className="settings-section-body config-form" onSubmit={(event) => void onSubmit(event)}>
              {loading ? <p className="page-subtitle">Loading…</p> : null}
              {settings && !settings.secretConfigured ? (
                <p className="auth-error" role="status">
                  The server has no shared secret yet (ONBOARDING_AUTOMATION_SECRET). Ask whoever
                  runs the API to set it; until then runs stay off.
                </p>
              ) : null}

              <div className="field">
                <label htmlFor="onboarding-webhook-url">Webhook URL</label>
                <input
                  autoComplete="off"
                  id="onboarding-webhook-url"
                  inputMode="url"
                  name="onboarding-webhook-url"
                  placeholder="https://n8n.example.com/webhook/…"
                  spellCheck={false}
                  type="url"
                  value={webhookUrl}
                  onChange={(event) => setWebhookUrl(event.target.value)}
                />
                <p className="field-hint">
                  The production URL of the n8n Webhook node. “Run automation” posts each run here.
                </p>
              </div>

              <label className="checkbox-field">
                <input
                  checked={enabled}
                  name="onboarding-automation-enabled"
                  type="checkbox"
                  onChange={(event) => setEnabled(event.target.checked)}
                />
                Turn on “Run automation” for this workspace
              </label>

              <fieldset className="automation-employers">
                <legend className="field-label">Employers</legend>
                <p className="field-hint">
                  Tell the workflow which client each employer is, and how its employee IDs start. A hire
                  whose employer is missing here is stopped with a message instead of the workflow
                  stopping without a word.
                </p>
                <p className="field-hint">
                  Employee IDs are made automatically, like the Notion sheet’s: TE, the employer’s code,
                  then a number, for example TE-PWR-0013. After the first hire the number carries on from
                  the highest one in use.
                </p>

                {visibleEmployers.length > 0 ? (
                  <div className="automation-employer-grid">
                    <span className="automation-employer-head">Employer</span>
                    <span className="automation-employer-head">Workflow client id</span>
                    <span className="automation-employer-head">ID code</span>
                    <span className="automation-employer-head">First number</span>
                    <span aria-hidden="true" />
                    {visibleEmployers.map((employer) => (
                      <div className="automation-employer-row" key={employer.organizationId}>
                        <span className="automation-employer-name">{employer.label}</span>
                        <input
                          aria-label={`${employer.label}: workflow client id`}
                          autoComplete="off"
                          name={`workflow-client-${employer.organizationId}`}
                          spellCheck={false}
                          value={clientIds[employer.organizationId] ?? ''}
                          onChange={(event) => {
                            const next = event.target.value;
                            setClientIds((current) => ({ ...current, [employer.organizationId]: next }));
                          }}
                        />
                        <input
                          aria-label={`${employer.label}: employee ID code`}
                          autoCapitalize="characters"
                          autoComplete="off"
                          maxLength={6}
                          name={`employee-id-code-${employer.organizationId}`}
                          spellCheck={false}
                          value={series[employer.organizationId]?.code ?? ''}
                          onChange={(event) => {
                            const code = event.target.value.toUpperCase();
                            setSeries((current) => ({
                              ...current,
                              [employer.organizationId]: { code, next: current[employer.organizationId]?.next ?? '1' },
                            }));
                          }}
                        />
                        <input
                          aria-label={`${employer.label}: first employee number`}
                          autoComplete="off"
                          inputMode="numeric"
                          name={`employee-id-next-${employer.organizationId}`}
                          spellCheck={false}
                          value={series[employer.organizationId]?.next ?? ''}
                          onChange={(event) => {
                            const next = event.target.value.replace(/\D/g, '');
                            setSeries((current) => ({
                              ...current,
                              [employer.organizationId]: { code: current[employer.organizationId]?.code ?? '', next },
                            }));
                          }}
                        />
                        <button
                          aria-label={`Remove ${employer.label}`}
                          className="icon-button"
                          type="button"
                          onClick={() => removeEmployer(employer.organizationId)}
                        >
                          <IconX aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="field-hint">No employers added yet.</p>
                )}

                {addableEmployers.length > 0 ? (
                  <div className="automation-employer-add">
                    <select
                      aria-label="Add an employer"
                      name="add-employer"
                      value=""
                      onChange={(event) => {
                        const organizationId = event.target.value;
                        if (organizationId !== '') setShown((current) => ({ ...current, [organizationId]: true }));
                      }}
                    >
                      <option value="">Add an employer…</option>
                      {addableEmployers.map((employer) => (
                        <option key={employer.organizationId} value={employer.organizationId}>
                          {employer.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </fieldset>

              <div className="field">
                <span className="field-label">Callback address</span>
                <div className="automation-callback">
                  <code>{callbackUrl}</code>
                  <button
                    className="button button-secondary"
                    type="button"
                    onClick={() => void onCopyCallback()}
                  >
                    <IconCopy aria-hidden="true" size={theme.icon.size.sm} stroke={theme.icon.stroke.sm} />
                    Copy
                  </button>
                </div>
                <p className="field-hint">
                  The workflow POSTs its result here with the shared secret as a bearer token. Every
                  run also carries this address in its payload.
                </p>
              </div>

              <div>
                <button className="button button-primary" disabled={!dirty || saving} type="submit">
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          </section>
        )}
      </div>
    </main>
  );
};
