import { gql } from '@apollo/client';

const JOB_POSTING_FIELDS = gql`
  fragment JobPostingFields on JobPosting {
    id
    title
    slug
    isPublished
    postedAt
    closesOn
    sourceHiringRequestId
    sourceOrganizationId
    description
    tagline
    responsibilities
    requirements
    note
    employmentType
    location
    salaryMin
    salaryMax
    salaryCurrency
    salaryPeriod
    publishSalaryRange
    listedOnWebsite
    applyUrl
    applyPath
    applicationCount
  }
`;

export const JOB_POSTINGS_DETAIL_QUERY = gql`
  ${JOB_POSTING_FIELDS}
  query JobPostingsDetail {
    jobPostings {
      ...JobPostingFields
    }
  }
`;

export const CREATE_JOB_POSTING_MUTATION = gql`
  ${JOB_POSTING_FIELDS}
  mutation CreateJobPosting($input: CreateJobPostingInput!) {
    createJobPosting(input: $input) {
      ...JobPostingFields
    }
  }
`;

export const UPDATE_JOB_POSTING_MUTATION = gql`
  ${JOB_POSTING_FIELDS}
  mutation UpdateJobPosting($input: UpdateJobPostingInput!) {
    updateJobPosting(input: $input) {
      ...JobPostingFields
    }
  }
`;

export const PUBLISH_JOB_POSTING_MUTATION = gql`
  ${JOB_POSTING_FIELDS}
  mutation PublishJobPosting($postingId: ID!) {
    publishJobPosting(postingId: $postingId) {
      ...JobPostingFields
    }
  }
`;
