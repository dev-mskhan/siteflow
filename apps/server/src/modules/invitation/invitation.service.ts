// apps/server/src/modules/invitation/invitation.service.ts
import { trace } from '@opentelemetry/api';
import { createLogger, withSpan } from '@siteflow/observability/server';
import { getDb } from '../../lib/db/index.js';
import { generateId } from '../../lib/id.js';
import { InvitationRepository, type InvitationWithRole } from './invitation.repository.js';
import { MembershipRepository } from '../membership/membership.repository.js';
import { OrganizationRepository } from '../organization/organization.repository.js';
import { OrganizationCacheService } from '../organization/organization.cache.service.js';
import { RbacCacheService } from '../rbac/rbac.cache.service.js';
import { auditService } from '../audit/audit.service.js';
import { writeOutboxEvent } from '../../lib/outbox/outbox.service.js';
import { generateOneTimeToken, hashOneTimeToken, createAccessToken } from '../auth/token.service.js';
import { ORG_QUEUES } from './invitation.jobs.js';
import { NotFoundError, ConflictError, ValidationError } from './invitation.errors.js';
import type { InvitationDTO, CreateInvitationInput } from './invitation.types.js';
import type { OrganizationContext } from '../rbac/rbac.types.js';
import { eq, and, gt } from 'drizzle-orm';
import type { Invitation } from '@siteflow/database/schema';
import { invitations, organizationMemberships, organizations, users, roles } from '@siteflow/database/schema';
import { hashPassword } from '../auth/password.service.js';
import { SessionService } from '../auth/session.service.js';
import { AuthRepository } from '../auth/auth.repository.js';
import { AuthCacheService } from '../auth/auth.cache.service.js';
import { toUserDTO } from '../auth/auth.service.js';
import type { UserDTO, RegisterInput } from '@siteflow/shared';
import { entitlementService } from '../billing/entitlement.service.js';
import { realtimeDeliveryManager } from '../notification/realtime/realtime.delivery.js';

const logger = createLogger({ name: 'invitation-service' });
const tracer = trace.getTracer('invitation-service');

export function toInvitationDTO(invite: InvitationWithRole | Invitation): InvitationDTO {
  const withRole = invite as InvitationWithRole;
  return {
    id: invite.id,
    organizationId: invite.organizationId,
    email: invite.email,
    roleId: invite.roleId,
    roleName: withRole.roleName,
    status: invite.status,
    expiresAt: invite.expiresAt.toISOString(),
    acceptedAt: invite.acceptedAt ? invite.acceptedAt.toISOString() : null,
    invitedBy: invite.invitedBy,
    createdAt: invite.createdAt.toISOString(),
  };
}

export class InvitationService {
  constructor(
    private repo = new InvitationRepository(),
    private membershipRepo = new MembershipRepository(),
    private orgRepo = new OrganizationRepository(),
  ) {}

  private get db() {
    return getDb();
  }

  async createInvitation(
    orgId: string,
    actorCtx: OrganizationContext,
    input: CreateInvitationInput,
  ): Promise<InvitationDTO> {
    return withSpan(tracer, 'invitation.createInvitation', async (span) => {
      span.setAttribute('organization.id', orgId);
      span.setAttribute('user.id', actorCtx.userId);
      span.setAttribute('invitee.email', input.email);
      logger.info({ orgId, email: input.email }, 'Creating organization invitation');

      // 1. Check if org exists
      const org = await this.orgRepo.findById(orgId);
      if (!org) throw new NotFoundError('Organization not found');

      // 1b. Check if role belongs to this organization
      const targetRole = await this.db
        .select()
        .from(roles)
        .where(and(eq(roles.id, input.roleId), eq(roles.organizationId, orgId)))
        .limit(1);

      if (!targetRole[0]) {
        throw new ValidationError('Role does not belong to this organization');
      }

      // 2. Check existing active membership (if user already registered)
      const existingUser = await this.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, input.email.toLowerCase()))
        .limit(1);

      if (existingUser[0]) {
        const existingMember = await this.membershipRepo.findByOrgAndUser(orgId, existingUser[0].id);
        if (existingMember) {
          throw new ConflictError('User is already a member of this organization');
        }
      }

      // 3. Check existing pending invitation
      const pendingInvite = await this.repo.findPendingByOrgAndEmail(orgId, input.email);
      if (pendingInvite) {
        throw new ConflictError('Pending invitation already exists for this email');
      }

      const { raw: rawToken, hash: tokenHash } = generateOneTimeToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

      const created = await this.db.transaction(async (tx) => {
        await entitlementService.assertCanInviteMember(orgId, tx);

        // Create Invitation row
        const invite = await this.repo.create(
          {
            organizationId: orgId,
            email: input.email,
            roleId: input.roleId,
            tokenHash,
            expiresAt,
            invitedBy: actorCtx.userId,
            status: 'PENDING',
          },
          tx,
        );

        span.setAttribute('invitation.id', invite.id);

        // Write Outbox Event for async queue processing
        await writeOutboxEvent(tx, ORG_QUEUES.SEND_INVITATION_EMAIL, {
          invitationId: invite.id,
          organizationId: orgId,
          email: input.email,
          orgName: input.orgName ?? org.name,
          inviterName: input.inviterName ?? 'Organization Admin',
          token: rawToken,
        });

        // Audit log
        await auditService.log(
          {
            organizationId: orgId,
            actorUserId: actorCtx.userId,
            action: 'member.invited',
            resourceType: 'Invitation',
            resourceId: invite.id,
            metadata: { email: input.email, roleId: input.roleId },
          },
          tx,
        );

        return invite;
      });

      return toInvitationDTO({ ...created, roleName: targetRole[0]!.name });
    });
  }

  async listInvitations(
    orgId: string,
    opts: { limit?: number } = {},
  ): Promise<{ data: InvitationDTO[]; nextCursor: string | null }> {
    return withSpan(tracer, 'invitation.listInvitations', async (span) => {
      span.setAttribute('organization.id', orgId);
      const limit = Math.min(opts.limit ?? 50, 100);
      const invites = await this.repo.findByOrg(orgId);
      // Member counts per org are bounded — simple limit-only pagination is sufficient
      const hasMore = invites.length > limit;
      const data = hasMore ? invites.slice(0, limit) : invites;
      return { data: data.map(toInvitationDTO), nextCursor: null };
    });
  }

  async cancelInvitation(
    orgId: string,
    invitationId: string,
    actorCtx: OrganizationContext,
  ): Promise<void> {
    return withSpan(tracer, 'invitation.cancelInvitation', async (span) => {
      span.setAttribute('organization.id', orgId);
      span.setAttribute('invitation.id', invitationId);
      span.setAttribute('user.id', actorCtx.userId);

      const invite = await this.repo.findById(invitationId);
      if (!invite || invite.organizationId !== orgId) {
        throw new NotFoundError('Invitation not found');
      }

      if (invite.status !== 'PENDING') {
        throw new ValidationError('Only pending invitations can be cancelled');
      }

      await this.db.transaction(async (tx) => {
        await entitlementService.lockOrganizationUsage(orgId, tx);
        const currentInvite = await tx
          .select({ status: invitations.status })
          .from(invitations)
          .where(and(eq(invitations.id, invitationId), eq(invitations.organizationId, orgId)))
          .limit(1);
        if (currentInvite[0]?.status !== 'PENDING') {
          throw new ValidationError('Only pending invitations can be cancelled');
        }

        await this.repo.updateStatus(invitationId, 'CANCELLED', tx);
        await auditService.log(
          {
            organizationId: orgId,
            actorUserId: actorCtx.userId,
            action: 'invitation.cancelled',
            resourceType: 'Invitation',
            resourceId: invitationId,
          },
          tx,
        );
      });
    });
  }

  async resendInvitation(
    orgId: string,
    invitationId: string,
    actorCtx: OrganizationContext,
    opts: { orgName?: string; inviterName?: string } = {},
  ): Promise<InvitationDTO> {
    return withSpan(tracer, 'invitation.resendInvitation', async (span) => {
      span.setAttribute('organization.id', orgId);
      span.setAttribute('invitation.id', invitationId);
      span.setAttribute('user.id', actorCtx.userId);

      const existing = await this.repo.findById(invitationId);
      if (!existing || existing.organizationId !== orgId) {
        throw new NotFoundError('Invitation not found');
      }
      if (existing.status !== 'PENDING') {
        throw new ValidationError('Only pending invitations can be resent');
      }

      // Verify the role still exists
      const targetRole = await this.db
        .select({ id: roles.id, name: roles.name })
        .from(roles)
        .where(and(eq(roles.id, existing.roleId), eq(roles.organizationId, orgId)))
        .limit(1);
      if (!targetRole[0]) {
        throw new ValidationError('The role assigned to this invitation no longer exists');
      }

      // Generate a fresh token — old hash becomes unreachable immediately
      const { raw: rawToken, hash: tokenHash } = generateOneTimeToken();
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const updated = await this.db.transaction(async (tx) => {
        // Rotate token and reset expiry in-place — no new row needed
        const [result] = await tx
          .update(invitations)
          .set({ tokenHash, expiresAt, updatedAt: new Date() })
          .where(
            and(
              eq(invitations.id, invitationId),
              eq(invitations.organizationId, orgId),
              eq(invitations.status, 'PENDING'),
            ),
          )
          .returning();

        if (!result) {
          throw new ValidationError('Invitation is no longer pending');
        }

        await writeOutboxEvent(tx, ORG_QUEUES.SEND_INVITATION_EMAIL, {
          invitationId: result.id,
          organizationId: orgId,
          email: result.email,
          orgName: opts.orgName ?? orgId,
          inviterName: opts.inviterName ?? 'Organization Admin',
          token: rawToken,
        });

        await auditService.log(
          {
            organizationId: orgId,
            actorUserId: actorCtx.userId,
            action: 'invitation.resent',
            resourceType: 'Invitation',
            resourceId: invitationId,
            metadata: { email: result.email, roleId: result.roleId },
          },
          tx,
        );

        return result;
      });

      return toInvitationDTO({ ...updated, roleName: targetRole[0]!.name });
    });
  }

  async getInvitationPreview(rawToken: string): Promise<{
    organizationName: string;
    roleName: string;
    inviterName: string | null;
    maskedEmail: string;
    expiresAt: string;
    status: string;
  }> {
    const tokenHash = hashOneTimeToken(rawToken);
    const rows = await this.db
      .select({
        email: invitations.email,
        status: invitations.status,
        expiresAt: invitations.expiresAt,
        organizationName: organizations.name,
        roleName: roles.name,
        inviterFirstName: users.firstName,
        inviterLastName: users.lastName,
      })
      .from(invitations)
      .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
      .innerJoin(roles, eq(roles.id, invitations.roleId))
      .leftJoin(users, eq(users.id, invitations.invitedBy))
      .where(eq(invitations.tokenHash, tokenHash))
      .limit(1);

    const row = rows[0];
    if (!row) {
      throw new NotFoundError('Invitation not found or invalid');
    }

    const [local = '', domain = ''] = row.email.split('@');
    const maskedEmail = `${local[0] ?? '*'}***@${domain}`;
    const inviterName =
      [row.inviterFirstName, row.inviterLastName].filter(Boolean).join(' ').trim() || null;
    const effectiveStatus =
      row.status === 'PENDING' && row.expiresAt < new Date() ? 'EXPIRED' : row.status;

    return {
      organizationName: row.organizationName,
      roleName: row.roleName,
      inviterName,
      maskedEmail,
      expiresAt: row.expiresAt.toISOString(),
      status: effectiveStatus,
    };
  }

  async acceptInvitation(rawToken: string, userId: string): Promise<{ organizationId: string }> {
    return withSpan(tracer, 'invitation.acceptInvitation', async (span) => {
      span.setAttribute('user.id', userId);

      // Verify the accepting user exists, has a verified email, and matches the invitation
      const acceptingUser = await this.db
        .select({ email: users.email, emailVerifiedAt: users.emailVerifiedAt })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      if (!acceptingUser[0]) {
        throw new ValidationError('User not found');
      }

      if (!acceptingUser[0].emailVerifiedAt) {
        throw new ValidationError(
          'Please verify your email address before accepting this invitation.',
        );
      }

      const tokenHash = hashOneTimeToken(rawToken);
      const invite = await this.repo.findPendingByTokenHash(tokenHash);

      if (!invite) {
        throw new NotFoundError('Invitation not found or invalid');
      }

      span.setAttribute('organization.id', invite.organizationId);
      span.setAttribute('invitation.id', invite.id);

      if (invite.expiresAt < new Date()) {
        throw new ValidationError('Invitation has expired');
      }

      // Email must match — show a partially masked hint so the user knows
      // which account to switch to without fully exposing the address.
      const normalizedInviteEmail = invite.email.toLowerCase();
      const normalizedUserEmail = acceptingUser[0].email.toLowerCase();
      if (normalizedInviteEmail !== normalizedUserEmail) {
        const [local, domain] = normalizedInviteEmail.split('@');
        const masked = `${local![0]}***@${domain}`;
        throw new ValidationError(
          `This invitation was sent to ${masked}. Sign in with that account to accept it.`,
        );
      }

      // Verify the invited role still exists and belongs to this org at accept time.
      // The role could have been deleted between send and accept.
      const invitedRole = await this.db
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.id, invite.roleId), eq(roles.organizationId, invite.organizationId)))
        .limit(1);
      if (!invitedRole[0]) {
        throw new ValidationError(
          'The role assigned to this invitation no longer exists. Ask your administrator to send a new invitation.',
        );
      }

      // Check if user is already a member of this org
      const existingMembership = await this.membershipRepo.findByOrgAndUser(invite.organizationId, userId);
      if (existingMembership) {
        throw new ConflictError('You are already a member of this organization');
      }

      await this.db.transaction(async (tx) => {
        await entitlementService.assertCanAcceptInvitation(invite.organizationId, tx);
        const currentInvite = await tx
          .select({ id: invitations.id })
          .from(invitations)
          .where(
            and(
              eq(invitations.id, invite.id),
              eq(invitations.organizationId, invite.organizationId),
              eq(invitations.status, 'PENDING'),
              gt(invitations.expiresAt, new Date()),
            ),
          )
          .limit(1);
        if (!currentInvite[0]) {
          throw new ValidationError('Invitation is no longer pending or has expired');
        }

        // 1. Create Organization Membership
        await tx.insert(organizationMemberships).values({
          id: generateId(),
          organizationId: invite.organizationId,
          userId,
          roleId: invite.roleId,
          status: 'ACTIVE',
          joinedAt: new Date(),
        });

        // 2. Mark Invitation ACCEPTED
        await this.repo.updateStatus(invite.id, 'ACCEPTED', tx);

        // 3. Audit log — both events for full vocabulary
        await auditService.log(
          {
            organizationId: invite.organizationId,
            actorUserId: userId,
            action: 'invitation.accepted',
            resourceType: 'Invitation',
            resourceId: invite.id,
            metadata: { invitationId: invite.id },
          },
          tx,
        );
        await auditService.log(
          {
            organizationId: invite.organizationId,
            actorUserId: userId,
            action: 'member.joined',
            resourceType: 'Membership',
            resourceId: invite.organizationId,
            metadata: { invitationId: invite.id },
          },
          tx,
        );
        await writeOutboxEvent(
          tx,
          'member.joined',
          {
            organizationId: invite.organizationId,
            userId,
            roleId: invite.roleId,
            invitationId: invite.id,
          },
          invite.organizationId,
        );
      });

      // Synchronous org list and RBAC permission cache invalidation AFTER transaction commit
      await new OrganizationCacheService().invalidateUserOrgList(userId);
      await new RbacCacheService().invalidate(invite.organizationId, userId);

      // Realtime notification to all connected tenant operators/members
      realtimeDeliveryManager.broadcastToTenant(invite.organizationId, {
        type: 'member.joined',
        organizationId: invite.organizationId,
        userId,
        roleId: invite.roleId,
      });

      return { organizationId: invite.organizationId };
    });
  }

  async registerAndAcceptInvitation(
    rawToken: string,
    input: RegisterInput,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<{
    user: UserDTO;
    accessToken: string;
    refreshToken: string;
    organizationId: string;
  }> {
    return withSpan(tracer, 'invitation.registerAndAcceptInvitation', async (span) => {
      const tokenHash = hashOneTimeToken(rawToken);
      const invite = await this.repo.findPendingByTokenHash(tokenHash);

      if (!invite) {
        throw new NotFoundError('Invitation not found or invalid');
      }

      span.setAttribute('organization.id', invite.organizationId);
      span.setAttribute('invitation.id', invite.id);

      if (invite.expiresAt < new Date()) {
        throw new ValidationError('Invitation has expired');
      }

      const normalizedInviteEmail = invite.email.toLowerCase();
      const normalizedInputEmail = input.email.trim().toLowerCase();
      if (normalizedInviteEmail !== normalizedInputEmail) {
        const [local = '', domain = ''] = normalizedInviteEmail.split('@');
        const masked = `${local[0] ?? '*'}***@${domain}`;
        throw new ValidationError(
          `Please register with the invited email address (${masked}) to join this workspace.`,
        );
      }

      const authRepo = new AuthRepository();
      const existingUser = await authRepo.findUserByEmail(normalizedInviteEmail);
      if (existingUser) {
        throw new ConflictError(
          'An account with this email already exists. Please sign in to accept this invitation.',
        );
      }

      const invitedRole = await this.db
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.id, invite.roleId), eq(roles.organizationId, invite.organizationId)))
        .limit(1);
      if (!invitedRole[0]) {
        throw new ValidationError(
          'The role assigned to this invitation no longer exists. Ask your administrator to send a new invitation.',
        );
      }

      const passwordHash = await hashPassword(input.password);
      const newUserId = generateId();

      const createdUser = await this.db.transaction(async (tx) => {
        await entitlementService.assertCanAcceptInvitation(invite.organizationId, tx);

        const currentInvite = await tx
          .select({ id: invitations.id })
          .from(invitations)
          .where(
            and(
              eq(invitations.id, invite.id),
              eq(invitations.organizationId, invite.organizationId),
              eq(invitations.status, 'PENDING'),
              gt(invitations.expiresAt, new Date()),
            ),
          )
          .limit(1);
        if (!currentInvite[0]) {
          throw new ValidationError('Invitation is no longer pending or has expired');
        }

        const [insertedUser] = await tx
          .insert(users)
          .values({
            id: newUserId,
            email: normalizedInviteEmail,
            passwordHash,
            firstName: input.firstName,
            lastName: input.lastName,
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
          })
          .returning();

        await tx.insert(organizationMemberships).values({
          id: generateId(),
          organizationId: invite.organizationId,
          userId: newUserId,
          roleId: invite.roleId,
          status: 'ACTIVE',
          joinedAt: new Date(),
        });

        await this.repo.updateStatus(invite.id, 'ACCEPTED', tx);

        await auditService.log(
          {
            organizationId: invite.organizationId,
            actorUserId: newUserId,
            action: 'invitation.accepted',
            resourceType: 'Invitation',
            resourceId: invite.id,
            metadata: { invitationId: invite.id, via: 'invite_signup' },
          },
          tx,
        );
        await auditService.log(
          {
            organizationId: invite.organizationId,
            actorUserId: newUserId,
            action: 'member.joined',
            resourceType: 'Membership',
            resourceId: invite.organizationId,
            metadata: { invitationId: invite.id, via: 'invite_signup' },
          },
          tx,
        );
        await writeOutboxEvent(
          tx,
          'member.joined',
          {
            organizationId: invite.organizationId,
            userId: newUserId,
            roleId: invite.roleId,
            invitationId: invite.id,
          },
          invite.organizationId,
        );

        return insertedUser!;
      });

      await new AuthCacheService().invalidateUserByEmail(normalizedInviteEmail);
      await new OrganizationCacheService().invalidateUserOrgList(newUserId);
      await new RbacCacheService().invalidate(invite.organizationId, newUserId);

      const sessionService = new SessionService();
      const { refreshToken, session } = await sessionService.createSession(
        createdUser.id,
        ipAddress,
        userAgent,
      );
      const accessToken = createAccessToken({
        sub: createdUser.id,
        email: createdUser.email,
        status: createdUser.status as any,
        sessionId: session.id,
      });

      realtimeDeliveryManager.broadcastToTenant(invite.organizationId, {
        type: 'member.joined',
        organizationId: invite.organizationId,
        userId: newUserId,
        roleId: invite.roleId,
      });

      return {
        user: toUserDTO(createdUser),
        accessToken,
        refreshToken,
        organizationId: invite.organizationId,
      };
    });
  }
}
