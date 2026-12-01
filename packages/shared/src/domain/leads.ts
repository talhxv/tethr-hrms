// A sales lead from the tethrhq.com "Book a call" form. `unverified` failed the
// website's captcha: it is kept for a person to follow up, but cannot book.
export const LEAD_STATUSES = ['new', 'unverified', 'callBooked', 'contacted', 'closed'] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_STATUS_LABELS: Readonly<Record<LeadStatus, string>> = {
  new: 'New',
  unverified: 'Unverified',
  callBooked: 'Call booked',
  contacted: 'Contacted',
  closed: 'Closed',
};

export const LEAD_NOTES_MAX_LENGTH = 5000;
