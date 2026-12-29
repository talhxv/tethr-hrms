import { Field, Float, ID, Int, ObjectType } from '@nestjs/graphql';

// One person's leave for one leave type and year, as their manager (and later
// HR) sees it: the allowance, what is used or waiting, and what is left.
@ObjectType('TeamLeaveBalance')
export class TeamLeaveBalanceView {
  @Field(() => ID)
  employeeId!: string;

  @Field()
  employeeName!: string;

  @Field(() => ID)
  leaveTypeId!: string;

  @Field()
  leaveTypeName!: string;

  @Field(() => Int)
  periodYear!: number;

  @Field(() => Float)
  entitledDays!: number;

  @Field(() => Float)
  usedDays!: number;

  @Field(() => Float)
  pendingDays!: number;

  @Field(() => Float)
  availableDays!: number;
}
