import { JOB_EMPLOYMENT_TYPE_LABELS } from '@hrms/shared';

import type { JobPosting } from './entities/job-posting.entity';

// One role as the tethrhq.com careers page renders it. The shape mirrors the
// website's own job record (src/lib/notion.js in the tethr repo), so the site
// can show HRMS roles and Notion roles side by side without a second renderer.
// Only advertised content goes out: nothing about the client, the request or
// the hiring workspace.
export type CareersJob = {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly department: string;
  readonly type: string;
  readonly location: string;
  readonly tagline: string;
  readonly blurb: string;
  readonly doList: readonly string[];
  readonly needList: readonly string[];
  readonly note: string;
  readonly compensation: string;
  readonly postedAt: string | null;
  readonly closesOn: string | null;
  // At most one of these is set: an outside application form, or the HRMS one.
  readonly applyUrl: string | null;
  readonly applyPath: string | null;
};

const PERIOD_LABELS: Readonly<Record<string, string>> = {
  hour: 'per hour',
  month: 'per month',
  year: 'per year',
};

const amount = (value: string, currency: string | null): string => {
  const formatted = Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (currency === null || currency === 'USD') return `$${formatted}`;
  return `${currency} ${formatted}`;
};

// "$1,000–$1,500 per month", "From PKR 150,000", or '' when the range is
// hidden or not set.
export const formatCompensation = (posting: JobPosting): string => {
  if (!posting.publishSalaryRange) return '';
  const { salaryMin, salaryMax, salaryCurrency } = posting;
  let range = '';
  if (salaryMin !== null && salaryMax !== null) {
    range =
      salaryMin === salaryMax
        ? amount(salaryMin, salaryCurrency)
        : `${amount(salaryMin, salaryCurrency)}–${amount(salaryMax, salaryCurrency)}`;
  } else if (salaryMin !== null) {
    range = `From ${amount(salaryMin, salaryCurrency)}`;
  } else if (salaryMax !== null) {
    range = `Up to ${amount(salaryMax, salaryCurrency)}`;
  }
  if (range === '') return '';
  const period = posting.salaryPeriod ? PERIOD_LABELS[posting.salaryPeriod] : undefined;
  return period ? `${range} ${period}` : range;
};

export const toCareersJob = (posting: JobPosting, applyPath: string | null): CareersJob => ({
  id: posting.id,
  slug: posting.slug,
  title: posting.title,
  department: posting.department ?? '',
  type: posting.employmentType ? JOB_EMPLOYMENT_TYPE_LABELS[posting.employmentType] : '',
  // Every Tethr role is remote unless the posting says otherwise.
  location: posting.location ?? 'Remote',
  tagline: posting.tagline ?? '',
  blurb: posting.description ?? '',
  doList: posting.responsibilities,
  needList: posting.requirements,
  note: posting.note ?? '',
  compensation: formatCompensation(posting),
  postedAt: posting.postedAt ? posting.postedAt.toISOString() : null,
  closesOn: posting.closesOn,
  applyUrl: posting.applyUrl,
  applyPath: posting.applyUrl ? null : applyPath,
});
