import { isFormFieldShown, shownFormFields } from './forms';

const hasAccount = { fieldKey: 'hasBankAlHabibAccount', equals: 'Yes' };

describe('isFormFieldShown', () => {
  it('always shows a field without a condition', () => {
    expect(isFormFieldShown(null, {})).toBe(true);
    expect(isFormFieldShown(undefined, {})).toBe(true);
  });

  it('shows a conditional field only on the matching answer', () => {
    expect(isFormFieldShown(hasAccount, { hasBankAlHabibAccount: 'Yes' })).toBe(true);
    expect(isFormFieldShown(hasAccount, { hasBankAlHabibAccount: ' Yes ' })).toBe(true);
    expect(isFormFieldShown(hasAccount, { hasBankAlHabibAccount: 'No' })).toBe(false);
    expect(isFormFieldShown(hasAccount, {})).toBe(false);
  });
});

describe('shownFormFields', () => {
  const fields = [
    { fieldKey: 'bankName', showWhen: null },
    { fieldKey: 'hasBankAlHabibAccount', showWhen: null },
    { fieldKey: 'bankBranchAddress', showWhen: hasAccount },
    // Depends on a field that is itself conditional.
    { fieldKey: 'branchNote', showWhen: { fieldKey: 'bankBranchAddress', equals: 'Other' } },
  ];

  it('drops the branch questions for someone without the account', () => {
    const shown = shownFormFields(fields, { hasBankAlHabibAccount: 'No' });
    expect(shown.map((field) => field.fieldKey)).toEqual(['bankName', 'hasBankAlHabibAccount']);
  });

  it('keeps them for someone with the account', () => {
    const shown = shownFormFields(fields, { hasBankAlHabibAccount: 'Yes' });
    expect(shown.map((field) => field.fieldKey)).toEqual([
      'bankName',
      'hasBankAlHabibAccount',
      'bankBranchAddress',
    ]);
  });

  it('hides a question whose controlling question was hidden, even if answered', () => {
    const shown = shownFormFields(fields, {
      hasBankAlHabibAccount: 'No',
      bankBranchAddress: 'Other',
    });
    expect(shown.map((field) => field.fieldKey)).toEqual(['bankName', 'hasBankAlHabibAccount']);
  });
});
