import { gql } from '@apollo/client';

// Who a request is with and who decided it, shared by every leave screen.
const LEAVE_REQUEST_ROUTING = gql`
  fragment LeaveRequestRouting on LeaveRequest {
    id
    employeeId
    employeeName
    leaveTypeId
    startDate
    endDate
    dayCount
    status
    reason
    submittedAt
    decidedAt
    decidedByUserId
    decidedByName
    decidedAs
    decisionNote
    approverEmployeeId
    approverName
    awaiting
  }
`;

export const LEAVE_TRIAGE_QUERY = gql`
  ${LEAVE_REQUEST_ROUTING}
  query LeaveTriage {
    employees {
      id
      employeeNumber
      firstName
      lastName
    }
    leaveTypes {
      id
      name
      code
    }
    leaveRequestInbox {
      ...LeaveRequestRouting
    }
  }
`;

export const APPROVE_TEAM_LEAVE_REQUEST_MUTATION = gql`
  ${LEAVE_REQUEST_ROUTING}
  mutation ApproveTeamLeaveRequest($input: ReviewLeaveRequestInput!) {
    approveTeamLeaveRequest(input: $input) {
      ...LeaveRequestRouting
    }
  }
`;

export const REJECT_TEAM_LEAVE_REQUEST_MUTATION = gql`
  ${LEAVE_REQUEST_ROUTING}
  mutation RejectTeamLeaveRequest($input: ReviewLeaveRequestInput!) {
    rejectTeamLeaveRequest(input: $input) {
      ...LeaveRequestRouting
    }
  }
`;

// A manager's own queue and team, from any login linked to an employee.
export const MY_TEAM_LEAVE_QUERY = gql`
  ${LEAVE_REQUEST_ROUTING}
  query MyTeamLeave {
    leaveTypes {
      id
      name
    }
    leaveApprovalsForMe {
      ...LeaveRequestRouting
    }
    myTeamLeaveBalances {
      employeeId
      employeeName
      leaveTypeId
      leaveTypeName
      periodYear
      entitledDays
      usedDays
      pendingDays
      availableDays
    }
  }
`;

export const APPROVE_REPORT_LEAVE_REQUEST_MUTATION = gql`
  ${LEAVE_REQUEST_ROUTING}
  mutation ApproveReportLeaveRequest($input: ReviewLeaveRequestInput!) {
    approveReportLeaveRequest(input: $input) {
      ...LeaveRequestRouting
    }
  }
`;

export const REJECT_REPORT_LEAVE_REQUEST_MUTATION = gql`
  ${LEAVE_REQUEST_ROUTING}
  mutation RejectReportLeaveRequest($input: ReviewLeaveRequestInput!) {
    rejectReportLeaveRequest(input: $input) {
      ...LeaveRequestRouting
    }
  }
`;
