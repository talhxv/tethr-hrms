import { renderSlack } from './notification.templates';

describe('leave Slack messages', () => {
  it('says who applied, for how long, and who it is waiting on', () => {
    const message = renderSlack('leaveRequested', {
      employeeName: 'Alex Morgan',
      leaveTypeName: 'Annual leave',
      startDate: 'Jan 04, 2027',
      endDate: 'Jan 05, 2027',
      dayCount: '2.0',
      workspaceName: 'Tethr HQ',
      waitingOn: 'Waiting on Jordan Lee',
      leaveUrl: 'https://app.tethrhq.com/leave',
    });
    expect(message).toContain('*Alex Morgan* applied for Annual leave');
    expect(message).toContain('(2.0 days)');
    expect(message).toContain('Waiting on Jordan Lee');
    expect(message).toContain('<https://app.tethrhq.com/leave|Open in the HRMS>');
  });

  it('escapes names so they cannot ping a channel or fake a link', () => {
    const message = renderSlack('leaveRequested', {
      employeeName: '<!channel> Alex',
      leaveTypeName: 'Annual leave',
      waitingOn: 'Waiting on <https://evil.test|HR>',
    });
    expect(message).not.toContain('<!channel>');
    expect(message).toContain('&lt;!channel&gt; Alex');
    expect(message).not.toContain('<https://evil.test|HR>');
  });

  it('marks a decision HR made on a manager-routed request', () => {
    const message = renderSlack('leaveDecided', {
      decision: 'approved',
      deciderName: 'Sam Rivera',
      employeeName: 'Alex Morgan',
      leaveTypeName: 'Annual leave',
      override: true,
    });
    expect(message).toContain(':white_check_mark: *Sam Rivera* approved *Alex Morgan*');
    expect(message).toContain('HR stepped in');
  });
});
