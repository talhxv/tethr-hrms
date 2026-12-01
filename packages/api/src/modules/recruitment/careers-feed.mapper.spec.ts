import { formatCompensation, toCareersJob } from './careers-feed.mapper';
import type { JobPosting } from './entities/job-posting.entity';

const posting = (overrides: Partial<JobPosting> = {}): JobPosting =>
  ({
    id: 'posting-1',
    slug: 'senior-developer',
    title: 'Senior developer',
    description: 'Build the platform.',
    tagline: 'Systems built right.',
    responsibilities: ['Ship features'],
    requirements: ['5 years of TypeScript'],
    note: null,
    employmentType: 'fullTime',
    location: null,
    department: 'Engineering',
    salaryMin: '1000.00',
    salaryMax: '1500.00',
    salaryCurrency: 'USD',
    salaryPeriod: 'month',
    publishSalaryRange: true,
    postedAt: new Date('2026-12-01T09:00:00Z'),
    closesOn: null,
    applyUrl: null,
    sourceHiringRequestId: 'request-1',
    sourceOrganizationId: 'client-org',
    ...overrides,
  }) as JobPosting;

describe('formatCompensation', () => {
  it('formats a dollar range with its period', () => {
    expect(formatCompensation(posting())).toBe('$1,000–$1,500 per month');
  });

  it('uses the currency code for other currencies', () => {
    expect(
      formatCompensation(
        posting({ salaryCurrency: 'PKR', salaryMin: '150000.00', salaryMax: null, salaryPeriod: null }),
      ),
    ).toBe('From PKR 150,000');
  });

  it('handles a ceiling only and a single figure', () => {
    expect(formatCompensation(posting({ salaryMin: null, salaryPeriod: null }))).toBe('Up to $1,500');
    expect(formatCompensation(posting({ salaryMax: '1000.00', salaryPeriod: 'year' }))).toBe(
      '$1,000 per year',
    );
  });

  it('says nothing when pay is hidden or not set', () => {
    expect(formatCompensation(posting({ publishSalaryRange: false }))).toBe('');
    expect(formatCompensation(posting({ salaryMin: null, salaryMax: null }))).toBe('');
  });
});

describe('toCareersJob', () => {
  it('maps a posting to the careers page shape', () => {
    expect(toCareersJob(posting(), '/apply/token')).toEqual({
      id: 'posting-1',
      slug: 'senior-developer',
      title: 'Senior developer',
      department: 'Engineering',
      type: 'Full-time',
      location: 'Remote',
      tagline: 'Systems built right.',
      blurb: 'Build the platform.',
      doList: ['Ship features'],
      needList: ['5 years of TypeScript'],
      note: '',
      compensation: '$1,000–$1,500 per month',
      postedAt: '2026-12-01T09:00:00.000Z',
      closesOn: null,
      applyUrl: null,
      applyPath: '/apply/token',
    });
  });

  it('sends applicants to the posting’s own apply link instead of the HRMS form', () => {
    const applyUrl = 'https://forms.gle/abc123';
    const job = toCareersJob(posting({ applyUrl }), '/apply/token');
    expect(job.applyUrl).toBe(applyUrl);
    expect(job.applyPath).toBeNull();
  });

  it('never exposes the client or the request behind a posting', () => {
    const job = toCareersJob(posting(), null) as Record<string, unknown>;
    expect(job).not.toHaveProperty('sourceOrganizationId');
    expect(job).not.toHaveProperty('sourceHiringRequestId');
  });
});
