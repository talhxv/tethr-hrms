// Template registry. Templates are plain functions, not a template language:
// the set of notifications the product actually sends is small, and typed keys
// mean a typo is a compile error. Keys are shared across channels so an email
// and its Slack alert stay in one place.

export type NotificationTemplateKey =
  | 'hiringRequestSubmitted'
  | 'hiringRequestUpdated'
  | 'applicationReceived'
  | 'preHireInvite'
  | 'onboardingDocumentsReady'
  | 'leadCaptured'
  | 'leadBooked'
  | 'leaveRequested'
  | 'leaveDecided'
  | 'leaveCancelled';

export type EmailTemplate = {
  readonly subject: string;
  readonly text: string;
};

const text = (data: Readonly<Record<string, unknown>>, key: string, fallback: string): string =>
  typeof data[key] === 'string' && data[key] !== '' ? (data[key] as string) : fallback;

// Slack reads <, > and & as markup, so text from outside is escaped: a name must
// not be able to ping a channel or disguise a link.
const slackEscape = (value: string): string =>
  value.replace(/\s+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// A link line, or null when the document is not there. Only web addresses are
// linked, and the characters that would end a Slack link early are encoded.
const slackLink = (data: Readonly<Record<string, unknown>>, key: string, label: string): string | null => {
  const url = typeof data[key] === 'string' ? (data[key] as string).trim() : '';
  if (!/^https?:\/\//i.test(url)) return null;
  const safe = url.replace(/&/g, '&amp;').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/\|/g, '%7C');
  return `<${safe}|${label}>`;
};

// Slack reads <, > and & as markup, so text a website visitor typed is escaped:
// a company name must not be able to ping a channel or disguise a link.
const slackText = (
  data: Readonly<Record<string, unknown>>,
  key: string,
  fallback: string,
): string =>
  text(data, key, fallback)
    .replace(/\s+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

// Slack shows this in each reader's own time zone; the ISO text is the fallback.
const slackTime = (isoTime: string): string => {
  const seconds = Math.floor(Date.parse(isoTime) / 1000);
  return Number.isFinite(seconds)
    ? `<!date^${seconds}^{date_short_pretty} at {time}|${isoTime}>`
    : 'an unknown time';
};

export const renderEmail = (
  templateKey: NotificationTemplateKey,
  data: Readonly<Record<string, unknown>>,
): EmailTemplate => {
  switch (templateKey) {
    case 'hiringRequestSubmitted':
      return {
        subject: `New hiring request: ${text(data, 'positionTitle', 'an untitled role')}`,
        text: [
          `A client submitted a new hiring request: "${text(data, 'positionTitle', 'an untitled role')}".`,
          '',
          `Request id: ${text(data, 'hiringRequestId', 'unknown')}`,
        ].join('\n'),
      };
    case 'applicationReceived':
      return {
        subject: `We received your application — ${text(data, 'positionTitle', 'the role')}`,
        text: [
          `Hi ${text(data, 'candidateName', 'there')},`,
          '',
          `Thanks for applying for ${text(data, 'positionTitle', 'the role')}. We have your details and CV, and the team will be in touch if there is a fit.`,
        ].join('\n'),
      };
    case 'preHireInvite':
      return {
        subject: `Your onboarding with ${text(data, 'employerName', 'Tethr')}`,
        text: [
          `Hi ${text(data, 'candidateName', 'there')},`,
          '',
          `Your offer from ${text(data, 'employerName', 'Tethr')} for the role of ${text(data, 'jobTitle', 'your new role')} has been sent to you by email.`,
          '',
          'To accept it and complete your onboarding, set up your login here:',
          text(data, 'inviteUrl', ''),
          '',
          `The link and the offer are valid until ${text(data, 'validUntil', 'the date in your offer letter')}. Please do not share this link: it is personal to you.`,
          '',
          'Tethr HR',
        ].join('\n'),
      };
    case 'onboardingDocumentsReady':
      return {
        subject: `Documents ready for review: ${text(data, 'candidateName', 'a new hire')}`,
        text: `The contract and salary letter for ${text(data, 'candidateName', 'a new hire')} are ready for HR review.`,
      };
    case 'leadCaptured':
      return {
        subject: `New lead: ${text(data, 'company', 'a company')}`,
        text: `${text(data, 'name', 'Someone')} from ${text(data, 'company', 'a company')} asked for a call.`,
      };
    case 'leadBooked':
      return {
        subject: `Call booked: ${text(data, 'company', 'a company')}`,
        text: `${text(data, 'name', 'Someone')} from ${text(data, 'company', 'a company')} booked a call.`,
      };
    case 'leaveRequested':
      return {
        subject: `Leave request from ${text(data, 'employeeName', 'your team')}`,
        text: [
          `Hi ${text(data, 'recipientName', 'there')},`,
          '',
          `${text(data, 'employeeName', 'Someone on your team')} applied for ${text(data, 'leaveTypeName', 'leave')} from ${text(data, 'startDate', '')} to ${text(data, 'endDate', '')} (${text(data, 'dayCount', '')} days).`,
          '',
          `Approve or reject it in the HRMS: ${text(data, 'actionUrl', '')}`,
        ].join('\n'),
      };
    case 'leaveDecided':
      return {
        subject: `Your leave request was ${text(data, 'decision', 'decided')}`,
        text: [
          `Hi ${text(data, 'recipientName', 'there')},`,
          '',
          `Your ${text(data, 'leaveTypeName', 'leave')} from ${text(data, 'startDate', '')} to ${text(data, 'endDate', '')} was ${text(data, 'decision', 'decided')} by ${text(data, 'deciderName', 'your manager')}.`,
          ...(text(data, 'note', '') === '' ? [] : ['', `Note: ${text(data, 'note', '')}`]),
          '',
          `See your requests: ${text(data, 'actionUrl', '')}`,
        ].join('\n'),
      };
    case 'leaveCancelled':
      return {
        subject: `Leave request cancelled: ${text(data, 'employeeName', 'your team')}`,
        text: [
          `Hi ${text(data, 'recipientName', 'there')},`,
          '',
          `${text(data, 'employeeName', 'Someone on your team')} cancelled their ${text(data, 'leaveTypeName', 'leave')} request for ${text(data, 'startDate', '')} to ${text(data, 'endDate', '')}. There is nothing for you to do.`,
        ].join('\n'),
      };
    case 'hiringRequestUpdated':
      return {
        subject: `Hiring request is now ${text(data, 'status', 'updated')}: ${text(data, 'positionTitle', 'an untitled role')}`,
        text: [
          `The hiring request "${text(data, 'positionTitle', 'an untitled role')}" moved to ${text(data, 'status', 'updated')}.`,
          '',
          `Request id: ${text(data, 'hiringRequestId', 'unknown')}`,
        ].join('\n'),
      };
  }
};

export const renderSlack = (
  templateKey: NotificationTemplateKey,
  data: Readonly<Record<string, unknown>>,
): string => {
  switch (templateKey) {
    case 'leadCaptured':
      return [
        `:telephone_receiver: New lead${data.verified === false ? ' (unverified)' : ''}: *${slackText(data, 'name', 'someone')}*, ${slackText(data, 'title', 'no title')} at *${slackText(data, 'company', 'a company')}*`,
        `Email: ${slackText(data, 'email', 'none')}`,
        `Challenge: ${slackText(data, 'challenge', 'not given')}`,
        `Hiring: ${slackText(data, 'headcount', 'not given')} · Timeline: ${slackText(data, 'timeline', 'not given')}`,
        `<${text(data, 'leadUrl', '')}|Open in the HRMS>`,
      ].join('\n');
    case 'leadBooked':
      return [
        `:calendar: Call booked: *${slackText(data, 'name', 'someone')}* at *${slackText(data, 'company', 'a company')}*, ${slackTime(text(data, 'callStartsAt', ''))}`,
        ...(text(data, 'meetingLink', '') === ''
          ? []
          : [`<${text(data, 'meetingLink', '')}|Join the meeting>`]),
        `<${text(data, 'leadUrl', '')}|Open in the HRMS>`,
      ].join('\n');
    case 'hiringRequestSubmitted':
      return `:briefcase: New hiring request: *${text(data, 'positionTitle', 'untitled role')}* (${text(data, 'hiringRequestId', 'unknown')})`;
    case 'applicationReceived':
      return `:inbox_tray: Application from *${text(data, 'candidateName', 'a candidate')}* for *${text(data, 'positionTitle', 'a role')}*`;
    case 'onboardingDocumentsReady': {
      const salaryLetter = slackLink(data, 'salaryLetterUrl', 'Salary account letter');
      const note = slackEscape(text(data, 'note', ''));
      const lines = [
        `:page_facing_up: *Documents ready for review:* ${slackEscape(text(data, 'candidateName', 'a new hire'))}, ${slackEscape(text(data, 'jobTitle', 'new role'))} at ${slackEscape(text(data, 'employerName', 'the employer'))}`,
        slackLink(data, 'contractUrl', 'Contract'),
        salaryLetter ?? `Salary account letter: not made${note === '' ? '' : ` (${note})`}`,
        slackLink(data, 'documentsFolderUrl', 'Open their Drive folder'),
        'HR manager: check each document, email the contract to the new hire, then click Mark contract sent on their onboarding in the HRMS. They can only sign it after that.',
      ];
      return lines.filter((line): line is string => line !== null).join('\n');
    }
    case 'preHireInvite':
      // Never post the link itself: it is a credential.
      return `:envelope: Onboarding portal invite emailed to *${text(data, 'candidateName', 'a candidate')}*`;
    case 'leaveRequested':
      return [
        `:palm_tree: *${slackText(data, 'employeeName', 'Someone')}* applied for ${slackText(data, 'leaveTypeName', 'leave')}: ${slackText(data, 'startDate', '')} to ${slackText(data, 'endDate', '')} (${slackText(data, 'dayCount', '')} days)${text(data, 'workspaceName', '') === '' ? '' : ` · ${slackText(data, 'workspaceName', '')}`}`,
        slackText(data, 'waitingOn', 'Waiting on HR'),
        `<${text(data, 'leaveUrl', '')}|Open in the HRMS>`,
      ].join('\n');
    case 'leaveDecided':
      return [
        `${text(data, 'decision', '') === 'approved' ? ':white_check_mark:' : ':x:'} *${slackText(data, 'deciderName', 'Someone')}* ${slackText(data, 'decision', 'decided')} *${slackText(data, 'employeeName', 'someone')}*'s ${slackText(data, 'leaveTypeName', 'leave')}: ${slackText(data, 'startDate', '')} to ${slackText(data, 'endDate', '')} (${slackText(data, 'dayCount', '')} days)${data.override === true ? ' · HR stepped in' : ''}`,
        `<${text(data, 'leaveUrl', '')}|Open in the HRMS>`,
      ].join('\n');
    case 'leaveCancelled':
      return `:leftwards_arrow_with_hook: *${slackText(data, 'employeeName', 'Someone')}* cancelled their ${slackText(data, 'leaveTypeName', 'leave')} request: ${slackText(data, 'startDate', '')} to ${slackText(data, 'endDate', '')}`;
    case 'hiringRequestUpdated':
      return `:arrows_counterclockwise: Hiring request *${text(data, 'positionTitle', 'untitled role')}* is now *${text(data, 'status', 'updated')}* (${text(data, 'hiringRequestId', 'unknown')})`;
  }
};
