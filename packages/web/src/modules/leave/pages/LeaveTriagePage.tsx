import { useMutation } from '@apollo/client';
import { formatDate, formatDateTime, type ApprovalStatus } from '@hrms/shared';
import type { MainColorName } from '@hrms/ui';
import {
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconFilterOff,
  IconPlaneDeparture,
  IconUserCheck,
  IconX,
} from '@tabler/icons-react';
import { useMemo, useState, type FormEvent, type MouseEvent } from 'react';

import { useQuery } from '../../../app/apollo-hooks';
import { StatusChip } from '../../../components/chip/StatusChip';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import { EmptyState } from '../../../components/empty-state/EmptyState';
import { SidePanel } from '../../../components/side-panel/SidePanel';
import {
  DataTable,
  toViewColumns,
  type ColumnDefinition,
} from '../../../components/table/DataTable';
import { useListView } from '../../../components/view-bar/useListView';
import { ViewBar } from '../../../components/view-bar/ViewBar';
import { useTheme } from '../../../providers/theme/useTheme';
import { useAuth } from '../../auth/hooks/useAuth';
import {
  APPROVE_REPORT_LEAVE_REQUEST_MUTATION,
  APPROVE_TEAM_LEAVE_REQUEST_MUTATION,
  LEAVE_TRIAGE_QUERY,
  REJECT_REPORT_LEAVE_REQUEST_MUTATION,
  REJECT_TEAM_LEAVE_REQUEST_MUTATION,
} from '../graphql/leave.operations';

type EmployeeRecord = {
  readonly id: string;
  readonly employeeNumber: string;
  readonly firstName: string;
  readonly lastName: string;
};
type LeaveTypeRecord = { readonly id: string; readonly name: string; readonly code: string };
type LeaveRequestRecord = {
  readonly id: string;
  readonly employeeId: string;
  readonly leaveTypeId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly dayCount: number;
  readonly status: ApprovalStatus;
  readonly reason: string | null;
  readonly submittedAt: string;
  readonly decidedAt: string | null;
  readonly decidedByUserId: string | null;
  readonly decisionNote: string | null;
  readonly employeeName: string | null;
  readonly approverEmployeeId: string | null;
  readonly approverName: string | null;
  readonly awaiting: 'manager' | 'hr' | null;
  readonly decidedAs: 'manager' | 'hr' | null;
  readonly decidedByName: string | null;
};
type LeaveTriageData = {
  readonly employees: readonly EmployeeRecord[];
  readonly leaveTypes: readonly LeaveTypeRecord[];
  readonly leaveRequestInbox: readonly LeaveRequestRecord[];
};

const statusLabel: Record<ApprovalStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

const statusColor: Record<ApprovalStatus, MainColorName> = {
  pending: 'amber',
  approved: 'green',
  rejected: 'tomato',
  cancelled: 'gray',
};

const fullName = (employee: EmployeeRecord | undefined): string =>
  employee ? `${employee.firstName} ${employee.lastName}` : 'Employee';

// A pending request waiting longer than this is flagged for HR to chase.
const OVERDUE_AFTER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const waitingLabel = (days: number): string =>
  days === 0 ? 'Sent today' : days === 1 ? 'Waiting 1 day' : `Waiting ${days} days`;

const daysWaiting = (request: LeaveRequestRecord): number =>
  Math.max(0, Math.floor((Date.now() - Date.parse(request.submittedAt)) / DAY_MS));

const isOverdue = (request: LeaveRequestRecord): boolean =>
  request.status === 'pending' && daysWaiting(request) > OVERDUE_AFTER_DAYS;

type WithKey = 'you' | 'manager' | 'hr';

// Who has the request, in words, and why HR has it when it does.
const withLabel = (request: LeaveRequestRecord): { readonly primary: string; readonly secondary: string } => {
  if (request.status !== 'pending') {
    if (request.status === 'cancelled') return { primary: 'Cancelled', secondary: 'By the employee' };
    return {
      primary: request.decidedByName ?? (request.decidedAs === 'manager' ? 'Manager' : 'HR'),
      secondary:
        request.decidedAs === 'hr' && request.approverEmployeeId ? 'HR stepped in' : 'Decided',
    };
  }
  if (request.awaiting === 'manager') {
    return { primary: request.approverName ?? 'Manager', secondary: 'Manager' };
  }
  return {
    primary: 'HR',
    secondary: request.approverEmployeeId
      ? `${request.approverName ?? 'Their manager'} has no login yet`
      : 'No manager set',
  };
};

export const LeaveTriagePage = () => {
  const { theme } = useTheme();
  const confirm = useConfirm();
  const { user } = useAuth();
  // HR decides anything; anyone else decides only what was routed to them.
  const isHr = user?.portal === 'tethr';
  const isRoutedToMe = (request: LeaveRequestRecord): boolean =>
    request.awaiting === 'manager' &&
    user?.employeeId != null &&
    request.approverEmployeeId === user.employeeId;
  const canDecideRequest = (request: LeaveRequestRecord): boolean =>
    request.status === 'pending' && (isHr || isRoutedToMe(request));
  const { data, loading, error, refetch } = useQuery<LeaveTriageData>(LEAVE_TRIAGE_QUERY);
  const [approveAsHr, { loading: approvingAsHr }] = useMutation(APPROVE_TEAM_LEAVE_REQUEST_MUTATION);
  const [rejectAsHr, { loading: rejectingAsHr }] = useMutation(REJECT_TEAM_LEAVE_REQUEST_MUTATION);
  const [approveAsManager, { loading: approvingAsManager }] = useMutation(
    APPROVE_REPORT_LEAVE_REQUEST_MUTATION,
  );
  const [rejectAsManager, { loading: rejectingAsManager }] = useMutation(
    REJECT_REPORT_LEAVE_REQUEST_MUTATION,
  );
  const approving = approvingAsHr || approvingAsManager;
  const rejecting = rejectingAsHr || rejectingAsManager;
  const requests = useMemo(() => data?.leaveRequestInbox ?? [], [data]);
  const employees = useMemo(
    () => new Map((data?.employees ?? []).map((employee) => [employee.id, employee])),
    [data?.employees],
  );
  const leaveTypes = useMemo(
    () => new Map((data?.leaveTypes ?? []).map((leaveType) => [leaveType.id, leaveType])),
    [data?.leaveTypes],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = requests.find((request) => request.id === selectedId) ?? null;
  const view = useListView({ routeKey: '/leave' });
  const withKey = (request: LeaveRequestRecord): WithKey | null => {
    if (request.status !== 'pending') return null;
    if (isRoutedToMe(request)) return 'you';
    return request.awaiting === 'manager' ? 'manager' : 'hr';
  };
  const visibleRequests = requests.filter((request) => {
    const statuses = view.filters.status ?? [];
    const types = view.filters.type ?? [];
    const withFilter = view.filters.with ?? [];
    if (statuses.length > 0 && !statuses.includes(request.status)) return false;
    if (types.length > 0 && !types.includes(request.leaveTypeId)) return false;
    if (withFilter.length > 0) {
      const key = withKey(request);
      if (key === null || !withFilter.includes(key)) return false;
    }
    return true;
  });
  const employeeLabel = (request: LeaveRequestRecord): string =>
    request.employeeName ?? fullName(employees.get(request.employeeId));
  const columns: readonly ColumnDefinition<LeaveRequestRecord>[] = [
    {
      key: 'employee',
      header: 'Employee',
      width: '20%',
      hideable: false,
      sortValue: (request) => employeeLabel(request),
      render: (request) => {
        const employee = employees.get(request.employeeId);
        return (
          <>
            <div className="employee-primary">{employeeLabel(request)}</div>
            <div className="employee-secondary">
              {employee?.employeeNumber ?? request.employeeId}
            </div>
          </>
        );
      },
    },
    {
      key: 'type',
      header: 'Type',
      width: '13%',
      sortValue: (request) => leaveTypes.get(request.leaveTypeId)?.name ?? 'Leave',
      render: (request) => leaveTypes.get(request.leaveTypeId)?.name ?? 'Leave',
    },
    {
      key: 'dates',
      header: 'Dates',
      width: '21%',
      sortValue: (request) => request.startDate,
      render: (request) => `${formatDate(request.startDate)} - ${formatDate(request.endDate)}`,
    },
    {
      key: 'days',
      header: 'Days',
      width: '10%',
      align: 'right',
      sortValue: (request) => request.dayCount,
      render: (request) => <span className="tabular-nums">{request.dayCount.toFixed(1)}</span>,
    },
    {
      key: 'with',
      header: 'With',
      width: '18%',
      sortValue: (request) => withLabel(request).primary,
      render: (request) => {
        const label = withLabel(request);
        return (
          <>
            <div className="employee-primary">{isRoutedToMe(request) ? 'You' : label.primary}</div>
            <div className="employee-secondary">{label.secondary}</div>
          </>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      width: '18%',
      hideable: false,
      sortValue: (request) => request.status,
      render: (request) => (
        <>
          <StatusChip color={statusColor[request.status]} label={statusLabel[request.status]} />
          {isOverdue(request) ? (
            <div className="employee-secondary leave-overdue tabular-nums">
              Waiting {daysWaiting(request)} days
            </div>
          ) : null}
        </>
      ),
    },
  ];
  const filters = [
    {
      key: 'status',
      label: 'Status',
      options: (Object.keys(statusLabel) as ApprovalStatus[]).map((value) => ({
        value,
        label: statusLabel[value],
      })),
    },
    {
      key: 'type',
      label: 'Type',
      options: [...leaveTypes.values()].map((leaveType) => ({
        value: leaveType.id,
        label: leaveType.name,
      })),
    },
    {
      key: 'with',
      label: 'Waiting on',
      options: [
        ...(user?.employeeId ? [{ value: 'you', label: 'You' }] : []),
        { value: 'manager', label: 'A manager' },
        { value: 'hr', label: 'HR' },
      ],
    },
  ];
  const [note, setNote] = useState('');
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const pendingCount = requests.filter((request) => request.status === 'pending').length;
  const withHrCount = requests.filter((request) => withKey(request) === 'hr').length;
  const overdueCount = requests.filter(isOverdue).length;
  const routeStep = (request: LeaveRequestRecord): { readonly title: string; readonly body: string } => {
    const managerName = request.approverName ?? 'their manager';
    if (!request.approverEmployeeId) {
      return { title: 'Sent to HR', body: 'No manager is set for them, so HR decides.' };
    }
    if (request.status === 'pending' && request.awaiting === 'hr') {
      return {
        title: 'Sent to HR for now',
        body: `${managerName} has no login yet, so HR decides until they can sign in.`,
      };
    }
    return {
      title: `Sent to ${managerName}`,
      body:
        request.status === 'pending'
          ? `${managerName} decides. HR can step in if they are away.`
          : 'Their manager at the time.',
    };
  };
  const decisionBody = (request: LeaveRequestRecord): string => {
    if (request.status === 'pending') return 'No decision yet.';
    if (request.status === 'cancelled') return 'The employee cancelled the request.';
    const by = request.decidedByName ? ` by ${request.decidedByName}` : '';
    const override = request.decidedAs === 'hr' && request.approverEmployeeId ? ' (HR stepped in)' : '';
    const note = request.decisionNote ? ` Note: ${request.decisionNote}` : '';
    return `${statusLabel[request.status]}${by}${override}.${note}`;
  };
  const selectedTrail = selected
    ? [
        {
          key: 'employee',
          icon: IconPlaneDeparture,
          title: 'Employee applied',
          meta: formatDateTime(selected.submittedAt),
          body: selected.reason ?? 'No reason given.',
        },
        {
          key: 'route',
          icon: IconClock,
          title: routeStep(selected).title,
          meta: selected.status === 'pending' ? waitingLabel(daysWaiting(selected)) : 'Routed',
          body: routeStep(selected).body,
        },
        {
          key: 'decision',
          icon: IconUserCheck,
          title: 'Decision',
          meta: selected.decidedAt ? formatDateTime(selected.decidedAt) : 'Waiting',
          body: decisionBody(selected),
        },
      ]
    : [];
  // HR deciding something a manager can still decide is an override: say so
  // first, so it is never done by accident.
  const needsOverride = (request: LeaveRequestRecord): boolean =>
    isHr && request.awaiting === 'manager' && !isRoutedToMe(request);

  const decide = async (action: 'approve' | 'reject'): Promise<void> => {
    if (!selected) return;
    setDecisionError(null);
    try {
      const asManager = isRoutedToMe(selected);
      const mutation = asManager
        ? action === 'approve'
          ? approveAsManager
          : rejectAsManager
        : action === 'approve'
          ? approveAsHr
          : rejectAsHr;
      await mutation({
        variables: { input: { leaveRequestId: selected.id, note: note || null } },
      });
      setNote('');
      await refetch();
    } catch (caught) {
      setDecisionError(caught instanceof Error ? caught.message : 'Could not update leave request');
    }
  };

  const confirmOverride = (request: LeaveRequestRecord, action: 'approve' | 'reject'): Promise<boolean> =>
    confirm({
      title: `${action === 'approve' ? 'Approve' : 'Reject'} instead of ${request.approverName ?? 'their manager'}?`,
      body: `This request is waiting on ${request.approverName ?? 'their manager'}. Your decision is recorded as HR stepping in.`,
      confirmLabel: action === 'approve' ? 'Approve as HR' : 'Reject as HR',
      tone: action === 'reject' ? 'danger' : 'default',
    });

  const onApprove = (event: FormEvent): void => {
    event.preventDefault();
    if (!selected) return;
    const request = selected;
    void (async () => {
      if (needsOverride(request) && !(await confirmOverride(request, 'approve'))) return;
      await decide('approve');
    })();
  };

  const onReject = async (event: MouseEvent<HTMLButtonElement>): Promise<void> => {
    event.preventDefault();
    if (!selected) return;
    const confirmed = needsOverride(selected)
      ? await confirmOverride(selected, 'reject')
      : await confirm({
          title: 'Reject this leave request?',
          body: 'The employee will see the request as rejected.',
          confirmLabel: 'Reject',
          tone: 'danger',
        });
    if (!confirmed) return;
    await decide('reject');
  };

  return (
    <section className="list-with-panel">
      <section className="leave-content" aria-labelledby="leave-title">
        <header className="page-header">
          <div>
            <h1 className="page-title" id="leave-title">
              {isHr ? 'Leave triage' : 'Leave requests'}
            </h1>
            <p className="page-subtitle">
              {isHr
                ? 'Managers decide their own team’s leave. Requests with no manager, or whose manager cannot sign in yet, come to HR.'
                : 'Leave requests from your team. Requests sent to you can be approved here.'}
            </p>
          </div>
        </header>

        <div className="metric-strip metric-strip-3 employee-metrics">
          <div className="metric-card">
            <div className="metric-label">Pending</div>
            <div className="metric-value">{loading ? '…' : pendingCount}</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">With HR</div>
            <div className="metric-value">{loading ? '…' : withHrCount}</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Waiting over {OVERDUE_AFTER_DAYS} days</div>
            <div className="metric-value">{loading ? '…' : overdueCount}</div>
          </div>
        </div>

        <section className="table-shell" aria-label="Leave requests">
          <ViewBar
            columns={toViewColumns(columns)}
            count={visibleRequests.length}
            filters={filters}
            view={view}
            viewLabel="All requests"
          />
          <DataTable
            columns={columns}
            emptyState={
              error ? (
                <EmptyState
                  icon={IconAlertTriangle}
                  title="Could not load leave requests"
                  description="Is the API running, and are you still signed in?"
                />
              ) : requests.length === 0 ? (
                <EmptyState
                  icon={IconPlaneDeparture}
                  title="No leave requests yet"
                  description="Requests submitted by employees will show up here for review."
                />
              ) : (
                <EmptyState
                  icon={IconFilterOff}
                  title="No requests match these filters"
                  description="Clear a filter to see more."
                  action={
                    <button className="button button-secondary" onClick={view.clearFilters} type="button">
                      Clear filters
                    </button>
                  }
                />
              )
            }
            getRowKey={(request) => request.id}
            hiddenColumns={view.hiddenColumns}
            loading={loading && !error}
            onHideColumn={view.hideColumn}
            onRowClick={(request) => setSelectedId(request.id)}
            onSort={view.setSort}
            rows={error ? [] : visibleRequests}
            selectedRowKey={selected?.id ?? null}
            sorts={view.sorts}
            tableClassName="data-table leave-triage-table"
          />
        </section>
      </section>

      <SidePanel
        isOpen={selected != null}
        onClose={() => setSelectedId(null)}
        title="Leave request"
      >
        {selected ? (
          <section className="self-service-section">
            <div className="panel-title-row">
              <div>
                <div className="panel-kicker">
                  {leaveTypes.get(selected.leaveTypeId)?.name ?? 'Leave'}
                </div>
                <h2 className="panel-title">{employeeLabel(selected)}</h2>
              </div>
              <IconPlaneDeparture aria-hidden="true" size={theme.icon.size.lg} stroke={theme.icon.stroke.lg} />
            </div>

            <div className="field-list">
              <div className="field-row">
                <span className="field-label">Status</span>
                <StatusChip color={statusColor[selected.status]} label={statusLabel[selected.status]} />
              </div>
              <div className="field-row">
                <span className="field-label">Dates</span>
                <span className="field-value">
                  {formatDate(selected.startDate)} - {formatDate(selected.endDate)}
                </span>
              </div>
              <div className="field-row">
                <span className="field-label">Days</span>
                <span className="field-value">{selected.dayCount.toFixed(1)}</span>
              </div>
            </div>

            <div className="request-note">
              <div className="employee-secondary">Employee reason</div>
              <p>{selected.reason ?? '-'}</p>
            </div>

            <div className="record-list leave-handshake-list">
              {selectedTrail.map((item) => {
                const Icon = item.icon;
                return (
                  <div className="record-item" key={item.key}>
                    <Icon size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
                    <div>
                      <div className="employee-primary">{item.title}</div>
                      <div className="employee-secondary">{item.meta}</div>
                      <div className="leave-trail-note">{item.body}</div>
                    </div>
                  </div>
                );
              })}
            </div>

            {canDecideRequest(selected) ? (
              <form className="config-form" onSubmit={onApprove}>
                {decisionError ? (
                  <p className="auth-error" role="alert">
                    {decisionError}
                  </p>
                ) : null}
                {needsOverride(selected) ? (
                  <p className="field-hint">
                    This is waiting on {selected.approverName ?? 'their manager'}. Deciding it here
                    records HR stepping in.
                  </p>
                ) : null}
                <div className="field">
                  <label htmlFor="leave-decision-note">Decision note</label>
                  <textarea
                    id="leave-decision-note"
                    name="leave-decision-note"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
                <div className="page-actions">
                  <button className="button button-primary" disabled={approving} type="submit">
                    <IconCheck aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
                    {approving ? 'Approving…' : 'Approve'}
                  </button>
                  <button
                    className="button button-secondary"
                    disabled={rejecting}
                    type="button"
                    onClick={onReject}
                  >
                    <IconX aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
                    {rejecting ? 'Rejecting…' : 'Reject'}
                  </button>
                </div>
              </form>
            ) : null}
          </section>
        ) : null}
      </SidePanel>
    </section>
  );
};
