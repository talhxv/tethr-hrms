import { useMutation } from '@apollo/client';
import {
  type FormEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useParams } from 'react-router-dom';

import { useQuery } from '../../../app/apollo-hooks';
import { uploadToSignedUrl } from '../../../app/upload';
import { useConfirm } from '../../../components/confirm/ConfirmProvider';
import {
  OnboardingCard,
  OnboardingFlow,
  useOnboardingSteps,
  type OnboardingStep,
} from '../../../components/onboarding/OnboardingFlow';
import { groupApplicationFields } from '../applicationSteps';
import { IntakeField } from '../components/IntakeField';
import { IntakeHeader } from '../components/IntakeHeader';
import { IntakeReview } from '../components/IntakeReview';
import { IntakeSuccess } from '../components/IntakeSuccess';
import { IntakeUnavailable } from '../components/IntakeUnavailable';
import {
  PREPARE_FORM_UPLOAD_MUTATION,
  PUBLIC_FORM_QUERY,
  SUBMIT_FORM_MUTATION,
} from '../graphql/forms.operations';
import type { IntakeFormField, IntakeUploadedFile } from '../graphql/intake.operations';
import {
  buildIntakeReviewGroups,
  intakeSubmissionInput,
  isIntakeStepSatisfied,
  visibleIntakeGroups,
} from '../intakeSteps';

type PublicFormRecord = {
  readonly id: string;
  readonly name: string;
  readonly fields: readonly IntakeFormField[];
};

type PreparedUploadAccess = {
  readonly storageKey: string;
  readonly url: string;
  readonly method: string;
  readonly expiresAt: string;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
};

type SubmitReceipt = {
  readonly id: string;
  readonly submittedAt: string;
};

// The anonymous application page, opened from a job posting's signed link. It
// wears the new-hire form's look (brand header, step rail, cards, a review
// step) so a candidate meets the same Tethr from their first form to their
// last. File answers go straight to object storage through a signed URL.
export const ApplyPage = () => {
  const confirm = useConfirm();
  const { token = '' } = useParams<{ token: string }>();
  const { data, loading, error } = useQuery<{ readonly formByLink: PublicFormRecord }>(
    PUBLIC_FORM_QUERY,
    { variables: { token }, skip: token.length === 0, fetchPolicy: 'network-only' },
  );
  const [prepareUpload] = useMutation<{
    readonly prepareFormFileUpload: PreparedUploadAccess;
  }>(PREPARE_FORM_UPLOAD_MUTATION);
  const [submitForm, { loading: submitting }] = useMutation<{
    readonly submitForm: SubmitReceipt;
  }>(SUBMIT_FORM_MUTATION);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, IntakeUploadedFile>>({});
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SubmitReceipt | null>(null);

  const form = data?.formByLink ?? null;
  const fieldGroups = useMemo(
    () => (form === null ? [] : groupApplicationFields(form.fields)),
    [form],
  );
  const steps = useMemo<readonly OnboardingStep[]>(
    () => [
      ...fieldGroups.map((group) => ({ key: group.key, label: group.label, hint: group.hint })),
      { key: 'application-review', label: 'Review', hint: 'Check your answers' },
    ],
    [fieldGroups],
  );
  // Only the questions this person is asked, given their answers so far.
  const visibleGroups = useMemo(
    () => visibleIntakeGroups(fieldGroups, answers),
    [fieldGroups, answers],
  );
  const stepValidity = useMemo(
    () => [
      ...visibleGroups.map((group) => isIntakeStepSatisfied(group.fields, answers, files)),
      true,
    ],
    [visibleGroups, answers, files],
  );
  const { stepIndex, maxReachedIndex, stepValid, isLastStep, goToStep, goNext, goBack } =
    useOnboardingSteps(stepValidity);

  // A half-written application is lost if the tab closes, so the browser asks
  // first, until it is sent.
  const hasAnswers =
    Object.values(answers).some((value) => value.trim() !== '') || Object.keys(files).length > 0;
  useEffect(() => {
    if (!hasAnswers || receipt !== null) return undefined;
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasAnswers, receipt]);

  const onAnswerChange = (fieldKey: string, value: string): void =>
    setAnswers((current) => ({ ...current, [fieldKey]: value }));

  const onFileSelected = async (field: IntakeFormField, file: File | null): Promise<void> => {
    if (file === null) return;
    setUploadingField(field.fieldKey);
    setFormError(null);
    try {
      const contentType = file.type || 'application/octet-stream';
      const prepared = await prepareUpload({
        variables: {
          input: {
            token,
            fieldKey: field.fieldKey,
            fileName: file.name,
            contentType,
            sizeBytes: file.size,
          },
        },
      });
      const access = prepared.data?.prepareFormFileUpload;
      if (!access) throw new Error('Could not prepare the upload');
      await uploadToSignedUrl(access, file);
      setFiles((current) => ({
        ...current,
        [field.fieldKey]: {
          fieldKey: field.fieldKey,
          storageKey: access.storageKey,
          fileName: file.name,
          contentType,
          sizeBytes: file.size,
        },
      }));
    } catch (caught) {
      const reason = caught instanceof Error ? caught.message : 'Could not upload the file';
      setFormError(
        `${reason.replace(/\.$/, '')}. Try again in a moment, or email hr@tethrhq.com if it keeps happening.`,
      );
    } finally {
      setUploadingField(null);
    }
  };

  // Cancel on the first step clears what the candidate typed, so it asks first.
  const onCancel = async (): Promise<void> => {
    const confirmed = await confirm({
      body: 'Everything you have entered so far will be removed.',
      cancelLabel: 'Keep editing',
      confirmLabel: 'Clear the form',
      title: 'Clear this application?',
      tone: 'danger',
    });
    if (!confirmed) return;
    setAnswers({});
    setFiles({});
    setFormError(null);
    goToStep(0);
  };

  const onFlowSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (form === null) return;
    if (!isLastStep) {
      goNext();
      return;
    }
    // The rail lets a candidate jump back to an earlier step and change it, so
    // every step is checked again before sending.
    const incompleteIndex = visibleGroups.findIndex(
      (group) => !isIntakeStepSatisfied(group.fields, answers, files),
    );
    if (incompleteIndex >= 0) {
      setFormError('Some steps are incomplete. Finish them before you apply.');
      goToStep(incompleteIndex);
      return;
    }
    setFormError(null);
    try {
      const asked = intakeSubmissionInput(visibleGroups, answers, files);
      const result = await submitForm({
        variables: {
          input: {
            token,
            answers: asked.answers.map((answer) => ({ ...answer })),
            files: asked.files.map((file) => ({ ...file })),
          },
        },
      });
      const submitted = result.data?.submitForm ?? null;
      if (submitted === null) throw new Error('Could not send your application');
      setReceipt(submitted);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'Could not send your application');
    }
  };

  const inCard = (children: ReactNode): ReactElement => (
    <main className="intake-page">
      <IntakeHeader />
      <section className="intake-card">{children}</section>
    </main>
  );

  if (loading) {
    return inCard(<p className="intake-page-copy">Loading the application…</p>);
  }
  if (error || form === null) {
    return inCard(
      <IntakeUnavailable
        description="Application links expire for security. Open the role again from tethrhq.com to get a fresh one."
        title="This link is no longer valid"
      />,
    );
  }
  if (receipt !== null) {
    return inCard(
      <IntakeSuccess
        message="Thanks for applying. The Tethr hiring team reads every application and will be in touch if there is a fit."
        reference={receipt.id.slice(0, 8)}
        title="Application sent"
      />,
    );
  }

  return (
    <main className="intake-page">
      <IntakeHeader />
      <OnboardingFlow
        backLabel="Tethr"
        formError={formError}
        helpContent={
          <>
            <p>
              Stuck on a step, or your CV will not upload? Email{' '}
              <a href="mailto:hr@tethrhq.com">hr@tethrhq.com</a> — we reply within one business day.
            </p>
            <p>Only the Tethr hiring team can see your application.</p>
          </>
        }
        isLastStep={isLastStep}
        maxReachedIndex={maxReachedIndex}
        stepIndex={stepIndex}
        stepValid={stepValid}
        steps={steps}
        submitLabel="Send application"
        submittingLabel="Sending…"
        submitting={submitting}
        subtitle="Tell us about yourself and the work you do."
        title={form.name}
        onBack={goBack}
        onCancel={() => void onCancel()}
        onStepSelect={goToStep}
        onSubmit={(event) => void onFlowSubmit(event)}
      >
        <div className="intake-card-head">
          <span aria-hidden="true" className="intake-card-rule" />
          <h1 className="intake-card-title">{form.name}</h1>
          <p className="intake-card-subtitle">
            Tell us about yourself and the work you do. Fields marked{' '}
            <span aria-hidden="true">*</span> are required.
          </p>
        </div>

        {visibleGroups.map((group, index) =>
          stepIndex === index ? (
            <OnboardingCard key={group.key} note={group.hint} title={group.label}>
              {group.fields.map((field) => (
                <IntakeField
                  field={field}
                  key={field.id}
                  onChange={onAnswerChange}
                  onFileSelected={(fieldForFile, file) => void onFileSelected(fieldForFile, file)}
                  uploadedFile={files[field.fieldKey] ?? null}
                  uploading={uploadingField === field.fieldKey}
                  value={answers[field.fieldKey] ?? ''}
                />
              ))}
            </OnboardingCard>
          ) : null,
        )}

        {isLastStep ? (
          <IntakeReview
            groups={buildIntakeReviewGroups(visibleGroups, answers, files)}
            onEditGroup={(groupIndex) => goToStep(groupIndex)}
          />
        ) : null}
      </OnboardingFlow>
    </main>
  );
};
