import { EMPLOYMENT_BASES } from '@hrms/shared';
import { Field, Float, ID, InputType, Int } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

@InputType()
export class OfferExtraInput {
  @Field()
  @IsString()
  @MaxLength(120)
  label!: string;

  @Field()
  @IsString()
  @MaxLength(200)
  value!: string;
}

@InputType()
export class CreateOfferInput {
  @Field(() => ID)
  @IsUUID()
  applicationId!: string;

  @Field(() => Float, { description: "Monthly base salary, in the employer's currency." })
  @IsNumber()
  @Min(1)
  baseSalary!: number;

  // Optional and normally left out: the offer is made in the employer's
  // currency (the application's offerCurrency). When sent it must match it.
  @Field(() => String, {
    nullable: true,
    description: "Optional. Must match the employer's currency (the application's offerCurrency).",
  })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  @Matches(/^[A-Za-z]{3}$/, { message: 'salaryCurrency must be a 3-letter ISO code' })
  salaryCurrency?: string | null;

  @Field()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be an ISO date (YYYY-MM-DD)' })
  startDate!: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  probationDays?: number | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  noticePeriodDays?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsIn([...EMPLOYMENT_BASES])
  employmentBasis?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'partTimeStartDate must be an ISO date (YYYY-MM-DD)' })
  partTimeStartDate?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'partTimeEndDate must be an ISO date (YYYY-MM-DD)' })
  partTimeEndDate?: string | null;

  // Monthly salary in the other of USD/PKR (see Offer.equivalentMonthlySalary).
  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(1)
  equivalentMonthlySalary?: number | null;

  @Field(() => [OfferExtraInput], { nullable: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => OfferExtraInput)
  extras?: OfferExtraInput[];

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string | null;
}

@InputType()
export class OfferIdInput {
  @Field(() => ID)
  @IsUUID()
  offerId!: string;
}

@InputType()
export class DeclineOfferInput {
  @Field(() => ID)
  @IsUUID()
  offerId!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}
