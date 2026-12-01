// Template registry. Templates are plain functions, not a template language:
// the set of notifications the product actually sends is small, and typed keys
// mean a typo is a compile error. Keys are shared across channels so an email
// and its Slack alert stay in one place.

export type NotificationTemplateKey =
  | 'hiringRequestSubmitted'
  | 'hiringRequestUpdated'
  | 'applicationReceived'
  | 'leadCaptured'
  | 'leadBooked';

export type EmailTemplate = {
  readonly subject: string;
  readonly text: string;
};

const text = (data: Readonly<Record<string, unknown>>, key: string, fallback: string): string =>
  typeof data[key] === 'string' && data[key] !== '' ? (data[key] as string) : fallback;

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
    case 'hiringRequestUpdated':
      return `:arrows_counterclockwise: Hiring request *${text(data, 'positionTitle', 'untitled role')}* is now *${text(data, 'status', 'updated')}* (${text(data, 'hiringRequestId', 'unknown')})`;
  }
};
