import { SEPARATION_TYPES, todayDateKey, type SeparationType } from '@hrms/shared';

import { exitTypeLabels } from '../employee.shared';

// What HR says when making someone inactive: why they are leaving, their last
// working day and, in their own words, the reason.
export type EmployeeExitDraft = {
  readonly type: SeparationType;
  readonly lastWorkingDay: string;
  readonly reason: string;
};

export const emptyEmployeeExit = (type: SeparationType = 'resignation'): EmployeeExitDraft => ({
  type,
  lastWorkingDay: todayDateKey(),
  reason: '',
});

type EmployeeExitFieldsProps = {
  // Keeps ids unique when the fields appear in more than one place.
  readonly idPrefix: string;
  readonly value: EmployeeExitDraft;
  readonly onChange: (next: EmployeeExitDraft) => void;
};

// The fields only; the caller owns the form, its submit button and errors.
// The last working day cannot be in the future: someone is made inactive on
// or after the day they leave.
export const EmployeeExitFields = ({ idPrefix, value, onChange }: EmployeeExitFieldsProps) => (
  <>
    <div className="field-group">
      <div className="field">
        <label htmlFor={`${idPrefix}-type`}>Why are they leaving?</label>
        <select
          id={`${idPrefix}-type`}
          name={`${idPrefix}-type`}
          autoComplete="off"
          value={value.type}
          onChange={(event) =>
            onChange({ ...value, type: event.target.value as SeparationType })
          }
        >
          {SEPARATION_TYPES.map((type) => (
            <option key={type} value={type}>
              {exitTypeLabels[type]}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-last-day`}>Last working day</label>
        <input
          id={`${idPrefix}-last-day`}
          name={`${idPrefix}-last-day`}
          autoComplete="off"
          type="date"
          required
          max={todayDateKey()}
          value={value.lastWorkingDay}
          onChange={(event) => onChange({ ...value, lastWorkingDay: event.target.value })}
        />
      </div>
    </div>
    <div className="field">
      <label htmlFor={`${idPrefix}-reason`}>Reason</label>
      <textarea
        id={`${idPrefix}-reason`}
        name={`${idPrefix}-reason`}
        autoComplete="off"
        placeholder="For example: took another offer…"
        required
        minLength={2}
        maxLength={1000}
        value={value.reason}
        onChange={(event) => onChange({ ...value, reason: event.target.value })}
      />
    </div>
  </>
);
