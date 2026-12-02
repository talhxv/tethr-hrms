import { gql } from '@apollo/client';

const LEAD_FIELDS = gql`
  fragment LeadFields on Lead {
    id
    name
    title
    company
    email
    challenge
    headcount
    timeline
    status
    notes
    callStartsAt
    callEndsAt
    meetingLink
    createdAt
  }
`;

export const WEBSITE_LEADS_QUERY = gql`
  ${LEAD_FIELDS}
  query WebsiteLeads {
    websiteLeads {
      ...LeadFields
    }
  }
`;

export const UPDATE_WEBSITE_LEAD_MUTATION = gql`
  ${LEAD_FIELDS}
  mutation UpdateWebsiteLead($input: UpdateLeadInput!) {
    updateWebsiteLead(input: $input) {
      ...LeadFields
    }
  }
`;
