import { Field, Float, ID, Int, ObjectType } from '@nestjs/graphql';

import { ApplicationView } from './application.output';

// What deleting a candidate removed besides their records: the employee IDs of
// hires it undid (free to be given to the next hire).
@ObjectType('DeletedCandidate')
export class DeletedCandidateView {
  @Field(() => [String])
  removedEmployeeNumbers!: string[];
}

@ObjectType('Candidate')
export class CandidateView {
  @Field(() => ID)
  id!: string;

  @Field()
  fullName!: string;

  @Field()
  email!: string;

  @Field(() => String, { nullable: true })
  phone!: string | null;

  @Field(() => String, { nullable: true })
  linkedin!: string | null;

  @Field(() => String, { nullable: true })
  portfolio!: string | null;

  @Field()
  source!: string;

  @Field()
  createdAt!: string;

  @Field(() => Int)
  applicationCount!: number;

  // The furthest stage any of their applications has reached; null when they
  // have not applied to anything yet.
  @Field(() => String, { nullable: true })
  stage!: string | null;
}

@ObjectType('CandidateDetail')
export class CandidateDetailView extends CandidateView {
  @Field(() => [ApplicationView])
  applications!: ApplicationView[];
}

@ObjectType('JobPosting')
export class JobPostingView {
  @Field(() => ID)
  id!: string;

  @Field()
  title!: string;

  @Field()
  slug!: string;

  @Field()
  isPublished!: boolean;

  @Field(() => String, { nullable: true })
  postedAt!: string | null;

  @Field(() => String, { nullable: true })
  closesOn!: string | null;

  @Field(() => Float, { nullable: true })
  salaryMin!: number | null;

  @Field(() => Float, { nullable: true })
  salaryMax!: number | null;

  @Field(() => String, { nullable: true })
  salaryCurrency!: string | null;

  // Null for a posting Tethr HR posted directly.
  @Field(() => ID, { nullable: true })
  sourceHiringRequestId!: string | null;

  // The workspace an accepted offer lands the hire in.
  @Field(() => ID)
  sourceOrganizationId!: string;

  @Field(() => String, { nullable: true })
  description!: string | null;

  @Field(() => String, { nullable: true })
  tagline!: string | null;

  @Field(() => [String])
  responsibilities!: string[];

  @Field(() => [String])
  requirements!: string[];

  @Field(() => String, { nullable: true })
  note!: string | null;

  @Field(() => String, { nullable: true })
  employmentType!: string | null;

  @Field(() => String, { nullable: true })
  location!: string | null;

  @Field(() => String, { nullable: true })
  department!: string | null;

  @Field(() => String, { nullable: true })
  salaryPeriod!: string | null;

  @Field()
  publishSalaryRange!: boolean;

  @Field()
  listedOnWebsite!: boolean;

  // The outside application form, when one replaces the HRMS form.
  @Field(() => String, { nullable: true })
  applyUrl!: string | null;

  // Minted on demand for a live posting (the request panel needs a link it can
  // copy after a reload); null when the posting is not published or the caller
  // did not ask for a fresh link.
  @Field(() => String, { nullable: true })
  applyPath!: string | null;
}

@ObjectType('PublishedPosting')
export class PublishedPostingView {
  @Field(() => ID)
  jobPostingId!: string;

  @Field()
  title!: string;

  // The signed public path an applicant opens; carries the posting as context.
  @Field()
  applyPath!: string;
}
