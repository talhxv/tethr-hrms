import {
  EMPLOYMENT_BASES,
  OFFER_CURRENCIES,
  otherOfferCurrency,
  type EmploymentBasis,
  type OfferCurrency,
} from '@hrms/shared';
import { useRef, useState, type FormEvent } from 'react';

import { focusFirstByName } from '../../../components/form/validation';

// What the hiring board sends to createOffer. Salaries are monthly.
export type OfferFormValues = {
  readonly baseSalary: number;
  readonly salaryCurrency: OfferCurrency;
  readonly equivalentMonthlySalary: number;
  readonly startDate: string;
  readonly probationDays: number | null;
  readonly noticePeriodDays: number | null;
  readonly employmentBasis: EmploymentBasis;
  readonly partTimeStartDate: string | null;
  readonly partTimeEndDate: string | null;
};

type OfferFormProps = {
  // Keeps ids unique when several applications are open in the panel.
  readonly idPrefix: string;
  readonly submitting: boolean;
  // Throws to show its message on the form.
  readonly onSubmit: (values: OfferFormValues) => Promise<void>;
  readonly onCancel: () => void;
};

const BASIS_LABELS: Record<EmploymentBasis, string> = {
  fullTime: 'Full-time',
  partTime: 'Part-time',
  intern: 'Internship',
};

const DEFAULT_PROBATION_DAYS = '90';
const DEFAULT_NOTICE_DAYS = '30';

const positive = (value: string): boolean => Number(value) > 0;
const days = (value: string): string => `${value} day${value === '1' ? '' : 's'}`;

/**
 * A new offer, in the order HR decides it: the monthly salary (with the same
 * figure in the other currency, since the letters print both), when they
 * start and how they are engaged, then the probation and notice terms, which
 * are usually the defaults and so stay folded away until changed.
 */
export const OfferForm = ({ idPrefix, submitting, onSubmit, onCancel }: OfferFormProps) => {
  const formRef = useRef<HTMLFormElement>(null);
  const [currency, setCurrency] = useState<OfferCurrency>('USD');
  const [salary, setSalary] = useState('');
  const [equivalent, setEquivalent] = useState('');
  const [startDate, setStartDate] = useState('');
  const [basis, setBasis] = useState<EmploymentBasis>('fullTime');
  const [partTimeFrom, setPartTimeFrom] = useState('');
  const [partTimeUntil, setPartTimeUntil] = useState('');
  const [probation, setProbation] = useState(DEFAULT_PROBATION_DAYS);
  const [notice, setNotice] = useState(DEFAULT_NOTICE_DAYS);
  const [editingTerms, setEditingTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The fields the last submit found missing, marked invalid until fixed.
  const [invalid, setInvalid] = useState<readonly string[]>([]);

  const other = otherOfferCurrency(currency) ?? 'PKR';
  const name = (field: string): string => `offer-${field}-${idPrefix}`;

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const missing = [
      ...(positive(salary) ? [] : [{ field: 'salary', label: 'the monthly salary' }]),
      ...(positive(equivalent) ? [] : [{ field: 'equivalent', label: `the salary in ${other}` }]),
      ...(startDate ? [] : [{ field: 'start', label: 'a start date' }]),
    ];
    setInvalid(missing.map((item) => item.field));
    if (missing.length > 0) {
      const labels = missing.map((item) => item.label);
      setError(
        `Add ${labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels.at(-1) ?? ''}` : labels[0]} first.`,
      );
      focusFirstByName(
        formRef.current,
        missing.map((item) => name(item.field)),
      );
      return;
    }
    setError(null);
    try {
      await onSubmit({
        baseSalary: Number(salary),
        salaryCurrency: currency,
        equivalentMonthlySalary: Number(equivalent),
        startDate,
        probationDays: probation === '' ? null : Number(probation),
        noticePeriodDays: notice === '' ? null : Number(notice),
        employmentBasis: basis,
        partTimeStartDate: basis === 'partTime' && partTimeFrom ? partTimeFrom : null,
        partTimeEndDate: basis === 'partTime' && partTimeUntil ? partTimeUntil : null,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not create the offer.');
    }
  };

  return (
    <form
      aria-labelledby={name('title')}
      className="offer-form"
      noValidate
      ref={formRef}
      onSubmit={(event) => void submit(event)}
    >
      <div className="offer-form-head">
        <span className="offer-form-title" id={name('title')}>
          New offer
        </span>
        <span className="offer-form-sub">
          The offer letter is drafted in Gmail for you to check and send.
        </span>
      </div>

      <div className="offer-form-section">
        <label className="offer-form-label" htmlFor={name('salary')}>
          Monthly salary
        </label>
        <div className="offer-money">
          <select
            aria-label="Currency"
            className="offer-money-currency"
            name={name('currency')}
            value={currency}
            onChange={(event) => setCurrency(event.target.value as OfferCurrency)}
          >
            {OFFER_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          <input
            autoComplete="off"
            className="offer-money-amount"
            id={name('salary')}
            inputMode="decimal"
            aria-invalid={invalid.includes('salary') || undefined}
            min={1}
            name={name('salary')}
            type="number"
            value={salary}
            onChange={(event) => setSalary(event.target.value)}
          />
          <span aria-hidden="true" className="offer-money-unit">
            / month
          </span>
        </div>
        <div className="offer-equivalent">
          <label htmlFor={name('equivalent')}>Same salary in {other}</label>
          <div className="offer-money offer-money-small">
            <span aria-hidden="true" className="offer-money-code">
              {other}
            </span>
            <input
              aria-describedby={name('equivalent-hint')}
              autoComplete="off"
              className="offer-money-amount"
              aria-invalid={invalid.includes('equivalent') || undefined}
              id={name('equivalent')}
              inputMode="decimal"
              min={1}
              name={name('equivalent')}
              type="number"
              value={equivalent}
              onChange={(event) => setEquivalent(event.target.value)}
            />
          </div>
          <span className="offer-form-hint" id={name('equivalent-hint')}>
            The letters print both.
          </span>
        </div>
      </div>

      <fieldset className="offer-segment">
        <legend>Engagement</legend>
        <div className="offer-segment-options">
          {EMPLOYMENT_BASES.map((option) => (
            <label className="offer-segment-option" key={option}>
              <input
                checked={basis === option}
                name={name('basis')}
                type="radio"
                value={option}
                onChange={() => setBasis(option)}
              />
              <span>{BASIS_LABELS[option]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="offer-form-row">
        <div className="field">
          <label htmlFor={name('start')}>Start date</label>
          <input
            aria-invalid={invalid.includes('start') || undefined}
            autoComplete="off"
            id={name('start')}
            name={name('start')}
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </div>
      </div>

      {basis === 'partTime' ? (
        <div className="offer-form-row">
          <div className="field">
            <label htmlFor={name('pt-start')}>Part-time from</label>
            <input
              autoComplete="off"
              id={name('pt-start')}
              name={name('pt-start')}
              type="date"
              value={partTimeFrom}
              onChange={(event) => setPartTimeFrom(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={name('pt-end')}>Part-time until</label>
            <input
              autoComplete="off"
              id={name('pt-end')}
              name={name('pt-end')}
              type="date"
              value={partTimeUntil}
              onChange={(event) => setPartTimeUntil(event.target.value)}
            />
          </div>
        </div>
      ) : null}

      {editingTerms ? (
        <div className="offer-form-row">
          <div className="field">
            <label htmlFor={name('probation')}>Probation</label>
            <div className="offer-days">
              <input
                autoComplete="off"
                id={name('probation')}
                inputMode="numeric"
                min={0}
                name={name('probation')}
                type="number"
                value={probation}
                onChange={(event) => setProbation(event.target.value)}
              />
              <span aria-hidden="true">days</span>
            </div>
          </div>
          <div className="field">
            <label htmlFor={name('notice')}>Notice period</label>
            <div className="offer-days">
              <input
                autoComplete="off"
                id={name('notice')}
                inputMode="numeric"
                min={0}
                name={name('notice')}
                type="number"
                value={notice}
                onChange={(event) => setNotice(event.target.value)}
              />
              <span aria-hidden="true">days</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="offer-terms">
          <span>
            {probation === '' ? 'No probation' : `Probation ${days(probation)}`} ·{' '}
            {notice === '' ? 'no notice period' : `notice ${days(notice)}`}
          </span>
          <button className="link-button" type="button" onClick={() => setEditingTerms(true)}>
            Change
          </button>
        </div>
      )}

      <p
        aria-live="polite"
        className={error ? 'auth-error offer-form-error' : 'offer-form-error'}
        role="status"
      >
        {error ?? ''}
      </p>

      <div className="offer-form-actions">
        <button className="button button-primary" disabled={submitting} type="submit">
          {submitting ? 'Creating…' : 'Create offer'}
        </button>
        <button className="button button-secondary" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
};
