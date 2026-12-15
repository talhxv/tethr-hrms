// A form question asked only when an earlier answer matches: the Bank Al Habib
// branch questions, say, only for someone who said they have that account.
// The form page and the API both decide through these two functions, so they
// always agree on which questions were asked.
export type FormFieldCondition = {
  readonly fieldKey: string;
  readonly equals: string;
};

type ConditionalFormField = {
  readonly fieldKey: string;
  readonly showWhen?: FormFieldCondition | null;
};

type FormAnswers = Readonly<Record<string, string | undefined>>;

export const isFormFieldShown = (
  showWhen: FormFieldCondition | null | undefined,
  answers: FormAnswers,
): boolean =>
  showWhen === null ||
  showWhen === undefined ||
  (answers[showWhen.fieldKey] ?? '').trim() === showWhen.equals;

/**
 * The fields a respondent is asked, given their answers. A hidden field's own
 * answer no longer counts, so a question that depends on a hidden one is
 * hidden too.
 */
export const shownFormFields = <TField extends ConditionalFormField>(
  fields: readonly TField[],
  answers: FormAnswers,
): readonly TField[] => {
  let shown = fields;
  // Each pass can only hide more fields, so this ends within fields.length passes.
  for (let pass = 0; pass <= fields.length; pass += 1) {
    const askedKeys = new Set(shown.map((field) => field.fieldKey));
    const asked = Object.fromEntries(
      Object.entries(answers).filter(([fieldKey]) => askedKeys.has(fieldKey)),
    );
    const next = fields.filter((field) => isFormFieldShown(field.showWhen, asked));
    if (next.length === shown.length) return next;
    shown = next;
  }
  return shown;
};
