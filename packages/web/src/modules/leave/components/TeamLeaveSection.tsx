import { useMutation } from '@apollo/client';
import { formatDate } from '@hrms/shared';
import { IconCheck, IconChevronRight, IconInbox, IconUsersGroup, IconX } from '@tabler/icons-react';
import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';

import { useQuery } from '../../../app/apollo-hooks';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import { useTheme } from '../../../providers/theme/useTheme';
import {
  APPROVE_REPORT_LEAVE_REQUEST_MUTATION,
  MY_TEAM_LEAVE_QUERY,
  REJECT_REPORT_LEAVE_REQUEST_MUTATION,
} from '../graphql/leave.operations';

type WaitingRequest = {
  readonly id: string;
  readonly employeeName: string | null;
  readonly leaveTypeId: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly dayCount: number;
  readonly reason: string | null;
  readonly submittedAt: string;
};

type TeamBalance = {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly leaveTypeId: string;
  readonly leaveTypeName: string;
  readonly periodYear: number;
  readonly entitledDays: number;
  readonly usedDays: number;
  readonly pendingDays: number;
  readonly availableDays: number;
};

type MyTeamLeaveData = {
  readonly leaveTypes: readonly { readonly id: string; readonly name: string }[];
  readonly leaveApprovalsForMe: readonly WaitingRequest[];
  readonly myTeamLeaveBalances: readonly TeamBalance[];
};

const dayFormat = new Intl.NumberFormat('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const days = (value: number): string => `${dayFormat.format(value)} days`;

// A manager's team leave. Anyone can be a manager, so this asks quietly: a
// login with nobody reporting to it (or before the permission exists) gets
// nothing back and nothing is shown.
const useMyTeamLeave = () => {
  const result = useQuery<MyTeamLeaveData>(MY_TEAM_LEAVE_QUERY);
  const data = result.error ? undefined : result.data;
  return {
    ...result,
    waiting: data?.leaveApprovalsForMe ?? [],
    balances: data?.myTeamLeaveBalances ?? [],
    leaveTypeNames: new Map((data?.leaveTypes ?? []).map((type) => [type.id, type.name])),
  };
};

// On the employee home: a manager with requests to decide sees how many, above
// everything else, and goes straight to them.
export const TeamLeaveAlert = () => {
  const { theme } = useTheme();
  const { waiting } = useMyTeamLeave();
  if (waiting.length === 0) return null;
  return (
    <section className="me-section" aria-label="Leave waiting for you">
      <nav className="app-tiles" aria-label="Waiting for you">
        <Link className="app-tile" to="/me/leave">
          <span className="app-tile-icon">
            <IconInbox aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
          </span>
          <span className="app-tile-copy">
            <span className="app-tile-label">
              {waiting.length === 1
                ? '1 leave request is waiting for you'
                : `${waiting.length} leave requests are waiting for you`}
            </span>
            <span className="app-tile-meta">
              {waiting.length === 1 ? 'Approve or reject it' : 'Approve or reject them'}
            </span>
          </span>
          <IconChevronRight aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
        </Link>
      </nav>
    </section>
  );
};

// On the employee leave page: what is waiting for the manager's decision, and
// how much leave each person on their team has left this year.
export const TeamLeaveSection = () => {
  const { theme } = useTheme();
  const confirm = useConfirm();
  const { waiting, balances, leaveTypeNames, refetch } = useMyTeamLeave();
  const [approve, { loading: approving }] = useMutation(APPROVE_REPORT_LEAVE_REQUEST_MUTATION);
  const [reject, { loading: rejecting }] = useMutation(REJECT_REPORT_LEAVE_REQUEST_MUTATION);
  const [notes, setNotes] = useState<Readonly<Record<string, string>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  // Which row is being decided, so only its button says so.
  const [busy, setBusy] = useState<{ readonly id: string; readonly action: 'approve' | 'reject' } | null>(null);

  if (waiting.length === 0 && balances.length === 0) return null;

  const decide = async (request: WaitingRequest, action: 'approve' | 'reject'): Promise<void> => {
    if (action === 'reject') {
      const confirmed = await confirm({
        title: `Reject ${request.employeeName ?? 'this'}’s leave?`,
        body: 'They will see the request as rejected, with your note.',
        confirmLabel: 'Reject',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    setErrors((current) => ({ ...current, [request.id]: '' }));
    setBusy({ id: request.id, action });
    try {
      const mutation = action === 'approve' ? approve : reject;
      await mutation({
        variables: { input: { leaveRequestId: request.id, note: notes[request.id] || null } },
      });
      setNotes((current) => ({ ...current, [request.id]: '' }));
      await refetch();
    } catch (caught) {
      setErrors((current) => ({
        ...current,
        [request.id]: caught instanceof Error ? caught.message : 'Could not save your decision. Try again.',
      }));
    } finally {
      setBusy(null);
    }
  };

  // One block per person, so a name is read once and their types sit under it.
  const people = [...new Set(balances.map((balance) => balance.employeeId))];
  // This year first; a later year only appears once leave is booked in it.
  const years = [...new Set(balances.map((balance) => balance.periodYear))].sort((left, right) => left - right);

  return (
    <>
      <section className="table-shell" aria-labelledby="team-leave-waiting-title">
        <div className="table-title-row">
          <h2 className="table-title" id="team-leave-waiting-title">
            <IconInbox aria-hidden="true" size={theme.icon.size.md} /> Waiting for you
          </h2>
          <div className="table-density tabular-nums">
            {waiting.length === 1 ? '1 request' : `${waiting.length} requests`}
          </div>
        </div>
        <div className="stack-list">
          {waiting.map((request) => (
            <div className="stack-row team-leave-request" key={request.id}>
              <div className="stack-row-copy">
                <div className="employee-primary">
                  {request.employeeName ?? 'Someone on your team'} ·{' '}
                  {leaveTypeNames.get(request.leaveTypeId) ?? 'Leave'}
                </div>
                <div className="employee-secondary tabular-nums">
                  {formatDate(request.startDate)} to {formatDate(request.endDate)} ·{' '}
                  {days(request.dayCount)} · applied {formatDate(request.submittedAt.slice(0, 10))}
                </div>
                {request.reason ? <div className="leave-trail-note">{request.reason}</div> : null}
                {errors[request.id] ? (
                  <p className="auth-error" role="alert">
                    {errors[request.id]}
                  </p>
                ) : null}
              </div>
              <div className="team-leave-actions">
                <input
                  aria-label={`Note for ${request.employeeName ?? 'this request'} (optional)`}
                  autoComplete="off"
                  className="record-field-control"
                  name={`team-leave-note-${request.id}`}
                  placeholder="Note (optional)…"
                  value={notes[request.id] ?? ''}
                  onChange={(event) =>
                    setNotes((current) => ({ ...current, [request.id]: event.target.value }))
                  }
                />
                <button
                  className="button button-primary"
                  disabled={approving || rejecting}
                  onClick={() => void decide(request, 'approve')}
                  type="button"
                >
                  <IconCheck aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
                  {busy?.id === request.id && busy.action === 'approve' ? 'Approving…' : 'Approve'}
                </button>
                <button
                  className="button button-secondary"
                  disabled={approving || rejecting}
                  onClick={() => void decide(request, 'reject')}
                  type="button"
                >
                  <IconX aria-hidden="true" size={theme.icon.size.md} stroke={theme.icon.stroke.md} />
                  {busy?.id === request.id && busy.action === 'reject' ? 'Rejecting…' : 'Reject'}
                </button>
              </div>
            </div>
          ))}
          {waiting.length === 0 ? (
            <p className="table-empty">Nothing is waiting for you. New requests from your team show up here.</p>
          ) : null}
        </div>
      </section>

      {balances.length > 0 ? (
        <section className="table-shell" aria-labelledby="team-leave-balances-title">
          <div className="table-title-row">
            <h2 className="table-title" id="team-leave-balances-title">
              <IconUsersGroup aria-hidden="true" size={theme.icon.size.md} /> Your team&rsquo;s leave
            </h2>
            <div className="table-density tabular-nums">{years.join(' and ')}</div>
          </div>
          <div className="data-table-wrap">
            <table className="data-table team-leave-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Type</th>
                  <th>Allowance</th>
                  <th>Used</th>
                  <th>Pending</th>
                  <th>Left</th>
                </tr>
              </thead>
              <tbody>
                {people.map((employeeId) => {
                  const rows = balances.filter((balance) => balance.employeeId === employeeId);
                  return (
                    <Fragment key={employeeId}>
                      {rows.map((balance, index) => (
                        <tr key={`${balance.employeeId}:${balance.leaveTypeId}:${balance.periodYear}`}>
                          <td data-label="Person">
                            {index === 0 ? (
                              <span className="employee-primary">{balance.employeeName}</span>
                            ) : null}
                          </td>
                          <td data-label="Type">
                            {balance.leaveTypeName}
                            {years.length > 1 ? (
                              <div className="employee-secondary tabular-nums">{balance.periodYear}</div>
                            ) : null}
                          </td>
                          <td className="tabular-nums" data-label="Allowance">{days(balance.entitledDays)}</td>
                          <td className="tabular-nums" data-label="Used">{days(balance.usedDays)}</td>
                          <td className="tabular-nums" data-label="Pending">{days(balance.pendingDays)}</td>
                          <td className="tabular-nums" data-label="Left">
                            <span className="employee-primary">{days(balance.availableDays)}</span>
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  );
};
