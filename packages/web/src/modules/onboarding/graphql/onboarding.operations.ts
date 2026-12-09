import { gql } from '@apollo/client';

const PRE_HIRE_FIELDS = `
  id
  status
  candidateName
  employerName
  jobTitle
  monthlySalary
  salaryCurrency
  startDate
  probationDays
  noticePeriodDays
  respondedAt
  hasEmployeeRecord
  formSubmittedAt
  contractSentAt
  contractSignedAt
  activatedAt
  offerValidUntil
  employmentBasis
  partTimeStartDate
  partTimeEndDate
  offerLetterUrl
  contractUrl
`;

// ---- The pre-hire portal ----

export const MY_PRE_HIRE_ONBOARDING_QUERY = gql`
  query MyPreHireOnboarding {
    myPreHireOnboarding {
      ${PRE_HIRE_FIELDS}
    }
  }
`;

export const MY_PRE_HIRE_FORM_LINK_QUERY = gql`
  query MyPreHireFormLink {
    myPreHireFormLink {
      token
      submitted
    }
  }
`;

export const RESPOND_TO_OFFER_MUTATION = gql`
  mutation RespondToOffer($input: RespondToOfferInput!) {
    respondToOffer(input: $input) {
      ${PRE_HIRE_FIELDS}
    }
  }
`;

export const SIGN_ONBOARDING_CONTRACT_MUTATION = gql`
  mutation SignOnboardingContract($input: SignContractInput!) {
    signOnboardingContract(input: $input) {
      ${PRE_HIRE_FIELDS}
    }
  }
`;

// ---- HR on the hiring board ----

export const ONBOARDING_FOR_OFFER_QUERY = gql`
  query OnboardingForOffer($offerId: ID!) {
    onboardingForOffer(offerId: $offerId) {
      ${PRE_HIRE_FIELDS}
      offerId
      offerStatus
      offerDraftUrl
      personalEmail
      employeeId
      employeeNumber
      formSubmissionId
      firstSignedInAt
      inviteExpiresAt
      inviteExpired
      responseName
      hireIssue
      contractSignedName
      deactivatedAt
      deactivationReason
      salaryLetterUrl
      documentsFolderUrl
      inviteUrl
      automationReady
      monthlySalaryUsd
      monthlySalaryPkr
      inviteEmailAvailable
      runs {
        id
        step
        status
        documentUrl
        message
        createdAt
        completedAt
      }
    }
  }
`;

export const CONTRACTS_TO_SEND_QUERY = gql`
  query ContractsToSend {
    contractsToSend {
      offerId
      candidateId
      candidateName
      personalEmail
      jobTitle
      employerName
      contractUrl
    }
  }
`;

export const MARK_ONBOARDING_CONTRACT_SENT_MUTATION = gql`
  mutation MarkOnboardingContractSent($offerId: ID!) {
    markOnboardingContractSent(offerId: $offerId)
  }
`;

export const RUN_ONBOARDING_STEP_MUTATION = gql`
  mutation RunOnboardingStep($input: RunOnboardingStepInput!) {
    runOnboardingStep(input: $input) {
      id
      status
    }
  }
`;

export const SET_ONBOARDING_DOCUMENT_MUTATION = gql`
  mutation SetOnboardingDocument($input: SetOnboardingDocumentInput!) {
    setOnboardingDocument(input: $input)
  }
`;

export const EXTEND_PRE_HIRE_OFFER_MUTATION = gql`
  mutation ExtendPreHireOffer($offerId: ID!) {
    extendPreHireOffer(offerId: $offerId) {
      validUntil
      inviteUrl
    }
  }
`;

export const SET_ONBOARDING_SALARIES_MUTATION = gql`
  mutation SetOnboardingSalaries($input: SetOnboardingSalariesInput!) {
    setOnboardingSalaries(input: $input)
  }
`;

export const EMAIL_PRE_HIRE_INVITE_MUTATION = gql`
  mutation EmailPreHireInvite($offerId: ID!) {
    emailPreHireInvite(offerId: $offerId) {
      sentTo
      expiresAt
    }
  }
`;

export const ACTIVATE_PRE_HIRE_MUTATION = gql`
  mutation ActivatePreHire($offerId: ID!) {
    activatePreHire(offerId: $offerId)
  }
`;

export const DEACTIVATE_PRE_HIRE_MUTATION = gql`
  mutation DeactivatePreHire($input: DeactivateOnboardingInput!) {
    deactivatePreHire(input: $input)
  }
`;

// ---- Settings → Automations ----

export const ONBOARDING_AUTOMATION_SETTINGS_QUERY = gql`
  query OnboardingAutomationSettings {
    onboardingAutomationSettings {
      webhookUrl
      enabled
      secretConfigured
      callbackPath
      ready
      clientLinks {
        organizationId
        clientId
        employeeIdCode
        nextEmployeeNumber
      }
    }
  }
`;

export const UPDATE_ONBOARDING_AUTOMATION_SETTINGS_MUTATION = gql`
  mutation UpdateOnboardingAutomationSettings($input: UpdateOnboardingAutomationSettingsInput!) {
    updateOnboardingAutomationSettings(input: $input) {
      webhookUrl
      enabled
      secretConfigured
      callbackPath
      ready
      clientLinks {
        organizationId
        clientId
        employeeIdCode
        nextEmployeeNumber
      }
    }
  }
`;
