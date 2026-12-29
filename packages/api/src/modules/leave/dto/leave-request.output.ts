import { Field, Float, ID, ObjectType } from '@nestjs/graphql';

@ObjectType('LeaveRequest')
export class LeaveRequestView {
  @Field(() => ID)
  id!: string;

  @Field(() => ID)
  employeeId!: string;

  @Field(() => ID)
  leaveTypeId!: string;

  @Field()
  startDate!: string;

  @Field()
  endDate!: string;

  @Field(() => Float)
  dayCount!: number;

  @Field()
  status!: string;

  @Field(() => String, { nullable: true })
  reason!: string | null;

  @Field()
  submittedAt!: string;

  @Field(() => String, { nullable: true })
  decidedAt!: string | null;

  @Field(() => ID, { nullable: true })
  decidedByUserId!: string | null;

  // Display names, so screens without access to the employee list (a
  // manager's own login) can still say who asked and who it is with.
  @Field(() => String, { nullable: true })
  employeeName!: string | null;

  @Field(() => ID, { nullable: true })
  approverEmployeeId!: string | null;

  @Field(() => String, { nullable: true })
  approverName!: string | null;

  // Who a pending request is waiting on: "manager" when it was routed to a
  // manager who can sign in, "hr" otherwise. Null once decided.
  @Field(() => String, { nullable: true })
  awaiting!: 'manager' | 'hr' | null;

  // Who decided: the manager it was routed to, or HR stepping in.
  @Field(() => String, { nullable: true })
  decidedAs!: 'manager' | 'hr' | null;

  @Field(() => String, { nullable: true })
  decidedByName!: string | null;

  @Field(() => String, { nullable: true })
  decisionNote!: string | null;
}
