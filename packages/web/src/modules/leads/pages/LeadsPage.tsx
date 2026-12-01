import { useMutation } from '@apollo/client';
import {
  formatDateTime,
  LEAD_NOTES_MAX_LENGTH,
  LEAD_STATUS_LABELS,
  LEAD_STATUSES,
  type LeadStatus,
} from '@hrms/shared';
import type { MainColorName } from '@hrms/ui';
import { IconAddressBook, IconAlertTriangle, IconRefresh, IconVideo } from '@tabler/icons-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { useQuery } from '../../../app/apollo-hooks';
import { StatusChip } from '../../../components/chip/StatusChip';
import { EmptyState } from '../../../components/empty-state/EmptyState';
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
import { UPDATE_WEBSITE_LEAD_MUTATION, WEBSITE_LEADS_QUERY } from '../graphql/lead.operations';

type LeadRecord = {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly company: string;
  readonly email: string;
  readonly challenge: string;
  readonly headcount: string;
  readonly timeline: string;
  readonly status: LeadStatus;
  readonly notes: string | null;
  readonly callStartsAt: string | null;
  readonly callEndsAt: string | null;
  readonly meetingLink: string | null;
  readonly createdAt: string;
};

const statusColors: Record<LeadStatus, MainColorName> = {
  new: 'blue',
  unverified: 'amber',
  callBooked: 'green',
  contacted: 'purple',
  closed: 'gray',
};

// Remounted per lead (keyed by id), so the draft always starts from that lead.
const LeadDetails = ({ lead }: { readonly lead: LeadRecord }) => {
  const { theme } = useTheme();
  const [updateLead, { loading: saving }] = useMutation(UPDATE_WEBSITE_LEAD_MUTATION);
  const [status, setStatus] = useState<LeadStatus>(lead.status);
  const [notes, setNotes] = useState(lead.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const isDirty = status !== lead.status || notes.trim() !== (lead.notes ?? '');

  const onSave = async (): Promise<void> => {
    setError(null);
    // Send only what changed, so saving a note cannot undo a status the
    // website set meanwhile (a call being booked).
    try {
      await updateLead({
        variables: {
          input: {
            leadId: lead.id,
            ...(status !== lead.status ? { status } : {}),
            ...(notes.trim() !== (lead.notes ?? '') ? { notes } : {}),
          },
        },
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the lead');
    }
  };

  const fact = (label: string, value: string) => (
    <FieldRow label={label} readOnly type="text" value={value} />
  );

  return (
    <div>
      <FieldGroup title="Contact">
        {fact('Name', lead.name)}
        {fact('Position', lead.title)}
        {fact('Company', lead.company)}
        <FieldRow
          display={
            <a className="record-link" href={`mailto:${lead.email}`}>
              {lead.email}
            </a>
          }
          label="Email"
          readOnly
          type="text"
          value={lead.email}
        />
      </FieldGroup>

      <FieldGroup title="Enquiry">
        {fact('Challenge', lead.challenge)}
        {fact('Headcount', lead.headcount)}
        {fact('Timeline', lead.timeline)}
        {fact('Received', formatDateTime(lead.createdAt))}
      </FieldGroup>

      <FieldGroup title="Call">
        {fact('Starts', lead.callStartsAt ? formatDateTime(lead.callStartsAt) : 'Not booked')}
        {lead.meetingLink ? (
          <FieldRow
            display={
              <a
                className="record-link"
                href={lead.meetingLink}
                rel="noreferrer"
                target="_blank"
              >
                {lead.meetingLink.replace('https://', '')}
              </a>
            }
            label="Meeting link"
            readOnly
            type="text"
            value={lead.meetingLink}
          />
        ) : null}
      </FieldGroup>

      <FieldGroup title="Follow-up">
        <FieldRow
          alwaysEditing
          label="Status"
          name="lead-status"
          onChange={(value) => setStatus(value as LeadStatus)}
          options={LEAD_STATUSES.map((value) => ({ value, label: LEAD_STATUS_LABELS[value] }))}
          type="select"
          value={status}
        />
        <div className="field">
          <label htmlFor="lead-notes">Notes</label>
          <textarea
            id="lead-notes"
            maxLength={LEAD_NOTES_MAX_LENGTH}
            name="lead-notes"
            onChange={(event) => setNotes(event.target.value)}
            value={notes}
          />
        </div>
      </FieldGroup>

      {error ? (
        <p className="auth-error record-panel-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="record-panel-actions record-panel-actions-wrap">
        <button
          className="button button-primary"
          disabled={saving || !isDirty}
          onClick={() => void onSave()}
          type="button"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        {lead.meetingLink ? (
          <>
            <a
              className="button button-secondary"
              href={lead.meetingLink}
              rel="noreferrer"
              target="_blank"
            >
              <IconVideo
                aria-hidden="true"
                size={theme.icon.size.md}
                stroke={theme.icon.stroke.md}
              />
              Join meeting
            </a>
            <button
              className="button button-secondary"
              onClick={() => {
                void navigator.clipboard
                  .writeText(lead.meetingLink ?? '')
                  .then(() => setCopied(true));
              }}
              type="button"
            >
              {copied ? 'Copied' : 'Copy meeting link'}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
};

export const LeadsPage = () => {
  const { theme } = useTheme();
  const { data, loading, error, refetch } = useQuery<{
    readonly websiteLeads: readonly LeadRecord[];
  }>(WEBSITE_LEADS_QUERY);
  const view = useListView({ routeKey: '/leads' });
  // The open lead is in the address, so a Slack alert can link straight to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('lead');

  const leads = data?.websiteLeads ?? [];
  const statusFilter = view.filters.status ?? [];
  const rows = leads.filter(
    (lead) => statusFilter.length === 0 || statusFilter.includes(lead.status),
  );
  const selected = leads.find((lead) => lead.id === selectedId) ?? null;

  const select = (leadId: string | null): void => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (leadId) next.set('lead', leadId);
      else next.delete('lead');
      return next;
    });
  };

  const columns: readonly ColumnDefinition<LeadRecord>[] = [
    {
      key: 'name',
      header: 'Lead',
      width: '32%',
      hideable: false,
      sortValue: (lead) => lead.name,
      render: (lead) => (
        <>
          <div className="employee-primary">{lead.name}</div>
          <div className="employee-secondary">
            {lead.title} · {lead.company}
          </div>
        </>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      width: '14%',
      sortValue: (lead) => lead.status,
      render: (lead) => (
        <StatusChip color={statusColors[lead.status]} label={LEAD_STATUS_LABELS[lead.status]} />
      ),
    },
    {
      key: 'need',
      header: 'Need',
      width: '22%',
      sortValue: (lead) => lead.challenge,
      render: (lead) => (
        <>
          <div className="truncate">{lead.challenge}</div>
          <div className="employee-secondary">
            Hiring {lead.headcount} · {lead.timeline}
          </div>
        </>
      ),
    },
    {
      key: 'call',
      header: 'Call',
      width: '16%',
      sortValue: (lead) => lead.callStartsAt ?? '',
      render: (lead) => (lead.callStartsAt ? formatDateTime(lead.callStartsAt) : '—'),
    },
    {
      key: 'received',
      header: 'Received',
      width: '16%',
      sortValue: (lead) => lead.createdAt,
      render: (lead) => formatDateTime(lead.createdAt),
    },
  ];

  return (
    <section className="list-with-panel">
      <section className="hiring-content" aria-labelledby="leads-title">
        <header className="page-header">
          <div>
            <h1 className="page-title" id="leads-title">
              Leads
            </h1>
            <p className="page-subtitle">
              People who asked for a call on tethrhq.com, with the time they booked.
            </p>
          </div>
          <div className="page-actions">
            <Tooltip label="Refresh leads">
              <button
                aria-label="Refresh leads"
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
          </div>
        </header>

        <section className="table-shell" aria-label="Leads">
          <ViewBar
            columns={toViewColumns(columns)}
            count={rows.length}
            filters={[
              {
                key: 'status',
                label: 'Status',
                options: LEAD_STATUSES.map((value) => ({
                  value,
                  label: LEAD_STATUS_LABELS[value],
                })),
              },
            ]}
            view={view}
            viewLabel="All leads"
          />
          <DataTable
            columns={columns}
            emptyState={
              error ? (
                <EmptyState
                  icon={IconAlertTriangle}
                  title="Could not load leads"
                  description="Leads are visible to admins and HR in the Tethr workspace."
                />
              ) : (
                <EmptyState
                  icon={IconAddressBook}
                  title={leads.length === 0 ? 'No leads yet' : 'No leads match this filter'}
                  description="New enquiries from the Book a call form appear here."
                />
              )
            }
            getRowKey={(lead) => lead.id}
            hiddenColumns={view.hiddenColumns}
            loading={loading && !error}
            onHideColumn={view.hideColumn}
            onRowClick={(lead) => select(lead.id)}
            onSort={view.setSort}
            rows={error ? [] : rows}
            selectedRowKey={selectedId}
            sorts={view.sorts}
            tableClassName="data-table"
          />
        </section>
      </section>

      <SidePanel isOpen={selected !== null} onClose={() => select(null)} title="Lead">
        {selected ? <LeadDetails key={selected.id} lead={selected} /> : null}
      </SidePanel>
    </section>
  );
};
