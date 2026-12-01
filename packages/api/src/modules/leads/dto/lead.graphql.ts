import { LEAD_NOTES_MAX_LENGTH, LEAD_STATUSES } from '@hrms/shared';
import { Field, ID, InputType, ObjectType } from '@nestjs/graphql';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

@ObjectType('Lead')
export class LeadView {
  @Field(() => ID)
  id!: string;

  @Field()
  name!: string;

  @Field()
  title!: string;

  @Field()
  company!: string;

  @Field()
  email!: string;

  @Field()
  challenge!: string;

  @Field()
  headcount!: string;

  @Field()
  timeline!: string;

  @Field()
  status!: string;

  @Field(() => String, { nullable: true })
  notes!: string | null;

  @Field(() => String, { nullable: true })
  callStartsAt!: string | null;

  @Field(() => String, { nullable: true })
  callEndsAt!: string | null;

  @Field(() => String, { nullable: true })
  meetingLink!: string | null;

  @Field()
  createdAt!: string;
}

@InputType()
export class UpdateLeadInput {
  @Field()
  @IsUUID()
  leadId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsIn([...LEAD_STATUSES])
  status?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(LEAD_NOTES_MAX_LENGTH)
  notes?: string | null;
}
