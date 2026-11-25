import { ONBOARDING_AUTOMATION_STEPS } from '@hrms/shared';
import { Field, ID, InputType } from '@nestjs/graphql';
import {
  IsBoolean,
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
export class SetOnboardingEmployeeNumberInput {
  @Field(() => ID)
  @IsUUID()
  offerId!: string;

  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  employeeNumber!: string;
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
export class UpdateOnboardingAutomationSettingsInput {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  webhookUrl?: string | null;

  @Field()
  @IsBoolean()
  enabled!: boolean;
}
