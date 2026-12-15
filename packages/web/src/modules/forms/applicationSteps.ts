import type { IntakeFormField } from './graphql/intake.operations';
import type { IntakeFieldStepGroup } from './intakeSteps';

// The job application's steps. Application forms carry no `step` on their
// fields, so the apply page groups the standard template's fields by key, in
// the order a candidate thinks about them. A field this list does not know
// (one HR added to the form) goes to a last "More about you" step, so the
// page never drops a question.
type ApplicationStep = {
  readonly label: string;
  readonly hint: string;
  readonly fieldKeys: readonly string[];
};

const APPLICATION_STEPS: readonly ApplicationStep[] = [
  {
    label: 'About you',
    hint: 'How to reach you',
    fieldKeys: ['fullName', 'email', 'phone', 'location', 'linkedin', 'portfolio'],
  },
  {
    label: 'Experience',
    hint: 'Your CV and background',
    fieldKeys: ['resume', 'currentTitle', 'yearsOfExperience', 'skills'],
  },
  {
    label: 'Salary and fit',
    hint: 'What you expect, and why you',
    fieldKeys: ['salaryCurrency', 'currentSalary', 'expectedSalary', 'coverNote'],
  },
];

const OTHER_STEP = { label: 'More about you', hint: 'A few more questions' };

export const groupApplicationFields = (
  fields: readonly IntakeFormField[],
): readonly IntakeFieldStepGroup[] => {
  const known = new Set(APPLICATION_STEPS.flatMap((step) => step.fieldKeys));
  const byKey = new Map(fields.map((field) => [field.fieldKey, field]));
  const steps = APPLICATION_STEPS.map((step) => ({
    label: step.label,
    hint: step.hint,
    fields: step.fieldKeys.flatMap((fieldKey) => {
      const field = byKey.get(fieldKey);
      return field === undefined ? [] : [field];
    }),
  }));
  const others = [...fields]
    .filter((field) => !known.has(field.fieldKey))
    .sort((left, right) => left.sortOrder - right.sortOrder);
  return [...steps, { ...OTHER_STEP, fields: others }]
    .filter((step) => step.fields.length > 0)
    .map((step, index) => ({
      key: `application-step-${index + 1}`,
      stepNumber: index + 1,
      label: step.label,
      hint: step.hint,
      fields: step.fields,
    }));
};
