import {
  APPLICATION_OUTCOMES,
  APPLICATION_STAGES,
  JOB_EMPLOYMENT_TYPES,
  JOB_SALARY_PERIODS,
  SEPARATION_TYPES,
} from '@hrms/shared';
import { Field, Float, Int, InputType } from '@nestjs/graphql';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

@InputType()
export class CreateCandidateInput {
  @Field()
  @IsString()
  @MaxLength(200)
  fullName!: string;

  @Field()
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  phone?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(320)
  linkedin?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(320)
  portfolio?: string;
}

@InputType()
export class UpdateApplicationInput {
  @Field()
  @IsUUID()
  applicationId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsIn([...APPLICATION_STAGES])
  stage?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsIn([...APPLICATION_OUTCOMES])
  outcome?: string;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  onHold?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  holdReason?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  manualRating?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string | null;
}

// The advertised content of a posting, shared by create and update. On update
// every field is optional and only the ones sent are changed.
@InputType({ isAbstract: true })
class JobPostingContentInput {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  tagline?: string | null;

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  responsibilities?: string[];

  @Field(() => [String], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  requirements?: string[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsIn([...JOB_EMPLOYMENT_TYPES])
  employmentType?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  location?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  department?: string | null;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  salaryMin?: number | null;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  salaryMax?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  salaryCurrency?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsIn([...JOB_SALARY_PERIODS])
  salaryPeriod?: string | null;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  publishSalaryRange?: boolean;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  listedOnWebsite?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsDateString()
  closesOn?: string | null;

  // An outside application form. Null or blank uses the HRMS form.
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  applyUrl?: string | null;
}

@InputType()
export class CreateJobPostingInput extends JobPostingContentInput {
  @Field()
  @IsString()
  @MaxLength(200)
  title!: string;

  // Where an accepted offer lands the hire: Tethr (omitted) or a client
  // workspace id. The service checks it is one of the two.
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsUUID()
  hireIntoOrganizationId?: string | null;

  // False saves a draft that is not live yet.
  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  publish?: boolean;
}

@InputType()
export class UpdateJobPostingInput extends JobPostingContentInput {
  @Field()
  @IsUUID()
  postingId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;
}

@InputType()
export class PublishHiringRequestInput {
  @Field()
  @IsUUID()
  hiringRequestId!: string;

  // The workspace the request belongs to. The Tethr board passes the row's
  // organization so the request is read there while the posting is created in
  // Tethr's own workspace; the service verifies the caller is an operator.
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsUUID()
  organizationId?: string | null;
}

// Why a hire who is an employee now is leaving, when deleting their candidate
// record makes them inactive.
@InputType()
export class CandidateEmployeeExitInput {
  @Field()
  @IsIn([...SEPARATION_TYPES])
  type!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(1000)
  reason!: string;

  @Field()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'lastWorkingDay must be an ISO date (YYYY-MM-DD)' })
  lastWorkingDay!: string;
}
