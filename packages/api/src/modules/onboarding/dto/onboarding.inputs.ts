import { ONBOARDING_AUTOMATION_STEPS } from '@hrms/shared';
import { Field, Float, ID, InputType, Int } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  Max,
  Min,
  ValidateNested,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

@InputType()
export class RunOnboardingStepInput {
  @Field(() => ID)
  @IsUUID()
  offerId!: string;

  @Field()
  @IsIn([...ONBOARDING_AUTOMATION_STEPS])
  step!: string;
}

@InputType()
export class SetOnboardingDocumentInput {
  @Field(() => ID)
  @IsUUID()
  offerId!: string;

  @Field()
  @IsIn(['offerLetter', 'contract', 'nda', 'salaryLetter', 'documentsFolder'])
  kind!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2000)
  url?: string | null;
}

@InputType()
export class DeactivateOnboardingInput {
  @Field(() => ID)
  @IsUUID()
  offerId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string | null;
}

@InputType()
export class RespondToOfferInput {
  @Field()
  @IsBoolean()
  accept!: boolean;

  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  fullName!: string;
}

@InputType()
export class SignContractInput {
  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  fullName!: string;
}

@InputType()
export class AcceptPreHireInviteInput {
  @Field()
  @IsString()
  @MaxLength(4000)
  token!: string;

  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}

@InputType()
export class SetOnboardingSalariesInput {
  @Field(() => ID)
  @IsUUID()
  offerId!: string;

  // The monthly salary in the offer's currency (the employer's). The other
  // currency's figure is cleared: the workflow works it out.
  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(1)
  monthlySalary?: number | null;

  // Older pages send both figures instead; still accepted together.
  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(1)
  monthlySalaryUsd?: number | null;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(1)
  monthlySalaryPkr?: number | null;
}

@InputType()
export class OnboardingWorkflowClientLinkInput {
  @Field(() => ID)
  @IsUUID()
  organizationId!: string;

  // Empty removes the link.
  @Field()
  @IsString()
  @MaxLength(200)
  clientId!: string;

  // How this employer's employee IDs start, e.g. PWR for TE-PWR-0013. Empty
  // means not set.
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  employeeIdCode?: string | null;

  // The first number to use when the workspace has no IDs in this series yet.
  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(999999)
  nextEmployeeNumber?: number | null;
}

@InputType()
export class UpdateOnboardingAutomationSettingsInput {
  // Replaces the whole set when given; left out, the links stay as they are.
  @Field(() => [OnboardingWorkflowClientLinkInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => OnboardingWorkflowClientLinkInput)
  clientLinks?: OnboardingWorkflowClientLinkInput[] | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  webhookUrl?: string | null;

  @Field()
  @IsBoolean()
  enabled!: boolean;
}
