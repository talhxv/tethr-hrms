import { toId, type OnboardingAutomationStep, type UserId } from '@hrms/shared';
import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';

import { ValidationFailedError } from '../../common/errors';
import { AuthService } from '../../core/auth/auth.service';
import { AuthPayload } from '../../core/auth/dto/auth-payload.output';
import { toCurrentUserView } from '../../core/auth/dto/current-user.output';
import { AuthorizationService } from '../../core/authz/authz.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { PermissionsGuard } from '../../core/authz/permissions.guard';
import { RequirePermissions } from '../../core/authz/require-permissions.decorator';

import {
  AcceptPreHireInviteInput,
  DeactivateOnboardingInput,
  RespondToOfferInput,
  RunOnboardingStepInput,
  SetOnboardingDocumentInput,
  SignContractInput,
  UpdateOnboardingAutomationSettingsInput,
  SetOnboardingSalariesInput,
} from './dto/onboarding.inputs';
import {
  ContractToSendView,
  ExtendedOfferView,
  OnboardingAutomationRunView,
  OnboardingAutomationSettingsView,
  PreHireInviteEmailView,
  OnboardingCaseView,
  PreHireFormLinkView,
  PreHireInviteView,
  PreHireOnboardingView,
  toCaseView,
  toInviteView,
  toPreHireView,
  toRunView,
  toSettingsView,
} from './dto/onboarding.outputs';
import { OnboardingAutomationService } from './onboarding-automation.service';
import { PreHireOnboardingService, type DocumentKind } from './pre-hire-onboarding.service';

// Three audiences:
// - Tethr HR on the hiring board (candidate:manage, re-checked as a platform
//   operator in the service because the case lives in the employer's workspace);
// - the pre-hire themself (onboarding:self — their own case and nothing else);
// - anyone holding an invite link (public; the signed link is the credential).
@Resolver()
export class OnboardingResolver {
  constructor(
    private readonly onboarding: PreHireOnboardingService,
    private readonly automation: OnboardingAutomationService,
    private readonly authService: AuthService,
    private readonly authorization: AuthorizationService,
  ) {}

  // ---- HR ----

  @Query(() => OnboardingCaseView, { nullable: true })
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async onboardingForOffer(
    @Args('offerId', { type: () => ID }) offerId: string,
  ): Promise<OnboardingCaseView | null> {
    const view = await this.onboarding.viewForOffer(offerId);
    return view ? toCaseView(view) : null;
  }

  // Hires whose contract is made and waiting for HR to review and send it.
  @Query(() => [ContractToSendView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async contractsToSend(): Promise<ContractToSendView[]> {
    return this.onboarding.contractsToSend();
  }

  // HR emailed the reviewed contract: it now appears in the hire's portal.
  @Mutation(() => Boolean)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async markOnboardingContractSent(
    @Args('offerId', { type: () => ID }) offerId: string,
  ): Promise<boolean> {
    await this.onboarding.markContractSent(offerId);
    return true;
  }

  @Mutation(() => OnboardingAutomationRunView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async runOnboardingStep(@Args('input') input: RunOnboardingStepInput): Promise<OnboardingAutomationRunView> {
    return toRunView(
      await this.onboarding.runStep(input.offerId, input.step as OnboardingAutomationStep),
    );
  }

  @Mutation(() => Boolean)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async setOnboardingDocument(@Args('input') input: SetOnboardingDocumentInput): Promise<boolean> {
    await this.onboarding.setDocument(input.offerId, input.kind as DocumentKind, input.url ?? null);
    return true;
  }

  @Mutation(() => ExtendedOfferView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async extendPreHireOffer(@Args('offerId', { type: () => ID }) offerId: string): Promise<ExtendedOfferView> {
    const { invite, validUntil } = await this.onboarding.extendOffer(offerId);
    return { validUntil: validUntil.toISOString(), inviteUrl: invite?.url ?? null };
  }

  @Mutation(() => Boolean)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async setOnboardingSalaries(@Args('input') input: SetOnboardingSalariesInput): Promise<boolean> {
    if (input.monthlySalary != null) {
      await this.onboarding.setMonthlySalary(input.offerId, input.monthlySalary);
      return true;
    }
    if (input.monthlySalaryUsd == null || input.monthlySalaryPkr == null) {
      throw new ValidationFailedError('Add the monthly salary.');
    }
    await this.onboarding.setSalaries(input.offerId, input.monthlySalaryUsd, input.monthlySalaryPkr);
    return true;
  }

  @Mutation(() => PreHireInviteEmailView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async emailPreHireInvite(@Args('offerId', { type: () => ID }) offerId: string): Promise<PreHireInviteEmailView> {
    const result = await this.onboarding.emailPortalInvite(offerId);
    return { sentTo: result.sentTo, expiresAt: result.expiresAt.toISOString() };
  }

  @Mutation(() => Boolean)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async activatePreHire(@Args('offerId', { type: () => ID }) offerId: string): Promise<boolean> {
    await this.onboarding.activate(offerId);
    return true;
  }

  @Mutation(() => Boolean)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async deactivatePreHire(@Args('input') input: DeactivateOnboardingInput): Promise<boolean> {
    await this.onboarding.deactivate(input.offerId, input.reason ?? null);
    return true;
  }

  // ---- The pre-hire ----

  @Query(() => PreHireOnboardingView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.onboardingSelf)
  async myPreHireOnboarding(): Promise<PreHireOnboardingView> {
    return toPreHireView(await this.onboarding.mine());
  }

  @Mutation(() => PreHireOnboardingView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.onboardingSelf)
  async respondToOffer(@Args('input') input: RespondToOfferInput): Promise<PreHireOnboardingView> {
    return toPreHireView(await this.onboarding.respond(input.accept, input.fullName));
  }

  @Query(() => PreHireFormLinkView, { nullable: true })
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.onboardingSelf)
  async myPreHireFormLink(): Promise<PreHireFormLinkView | null> {
    const link = await this.onboarding.formLink();
    return link ? { token: link.slug, submitted: link.submitted } : null;
  }

  @Mutation(() => PreHireOnboardingView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.onboardingSelf)
  async signOnboardingContract(@Args('input') input: SignContractInput): Promise<PreHireOnboardingView> {
    return toPreHireView(await this.onboarding.signContract(input.fullName));
  }

  // ---- Invite links (public) ----

  @Query(() => PreHireInviteView)
  async preHireInvite(@Args('token') token: string): Promise<PreHireInviteView> {
    return toInviteView(await this.onboarding.describeInvite(token));
  }

  @Mutation(() => AuthPayload)
  async acceptPreHireInvite(@Args('input') input: AcceptPreHireInviteInput): Promise<AuthPayload> {
    const { user, token } = await this.onboarding.acceptInvite(input.token, input.password);
    const access = await this.authorization.getAccessForUserInOrganization(user.id, user.organizationId);
    return { token, user: toCurrentUserView(user, access) };
  }

  // ---- Settings (hiring workspace) ----

  @Query(() => OnboardingAutomationSettingsView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.organizationManage)
  async onboardingAutomationSettings(): Promise<OnboardingAutomationSettingsView> {
    return toSettingsView(await this.automation.getSettings());
  }

  @Mutation(() => OnboardingAutomationSettingsView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.organizationManage)
  async updateOnboardingAutomationSettings(
    @Args('input') input: UpdateOnboardingAutomationSettingsInput,
  ): Promise<OnboardingAutomationSettingsView> {
    const user = await this.authService.getCurrentUser();
    return toSettingsView(
      await this.automation.updateSettings({
        webhookUrl: input.webhookUrl ?? null,
        enabled: input.enabled,
        clientKeys: input.clientLinks
          ? Object.fromEntries(input.clientLinks.map((link) => [link.organizationId, link.clientId]))
          : null,
        employeeIdSeries: input.clientLinks
          ? Object.fromEntries(
              input.clientLinks
                .filter((link) => (link.employeeIdCode ?? '').trim() !== '')
                .map((link) => [
                  link.organizationId,
                  { code: link.employeeIdCode ?? '', next: link.nextEmployeeNumber ?? 1 },
                ]),
            )
          : null,
        userId: toId<UserId>(user.id),
      }),
    );
  }
}
