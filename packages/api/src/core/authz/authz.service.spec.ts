import { toId, type OrganizationId, type RoleId, type UserId } from '@hrms/shared';
import type { Repository } from 'typeorm';

import type { TenantContextService } from '../tenancy/tenant-context.service';

import { AuthorizationService } from './authz.service';
import { PERMISSIONS } from './permissions';
import type { Role } from './role.entity';
import type { UserRoleAssignment } from './user-role-assignment.entity';

const ORGANIZATION = toId<OrganizationId>('org-1');
const USER = toId<UserId>('user-1');
const CLIENT_ROLE = toId<RoleId>('role-client');
const EMPLOYEE_ROLE = toId<RoleId>('role-employee');
const TETHR_ROLE = toId<RoleId>('role-tethr');

const role = (id: RoleId, key: string, permissions: string[]): Role => ({
  id,
  organizationId: ORGANIZATION,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  key,
  name: key,
  permissions,
  dataScope: 'organization',
});

describe('AuthorizationService', () => {
  it('unions assigned role permissions and chooses the highest-priority portal', async () => {
    const roles = {
      find: jest
        .fn()
        .mockResolvedValue([
          role(CLIENT_ROLE, 'clientAdmin', [PERMISSIONS.employeeRead]),
          role(EMPLOYEE_ROLE, 'employee', [PERMISSIONS.leaveOwnRead]),
        ]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([
        { userId: USER, roleId: CLIENT_ROLE },
        { userId: USER, roleId: EMPLOYEE_ROLE },
      ]),
    } as unknown as Repository<UserRoleAssignment>;
    const tenantContext = {} as TenantContextService;
    const service = new AuthorizationService(roles, assignments, tenantContext);

    const access = await service.getAccessForUserInOrganization(USER, ORGANIZATION);

    expect(access.portal).toBe('client');
    expect(access.roleKeys).toEqual(['clientAdmin', 'employee']);
    expect(access.permissions).toEqual(
      expect.arrayContaining([PERMISSIONS.employeeRead, PERMISSIONS.leaveOwnRead]),
    );
  });

  it('returns no portal and no permissions when the user has no assignment', async () => {
    const roles = { find: jest.fn() } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([]),
    } as unknown as Repository<UserRoleAssignment>;
    const tenantContext = {} as TenantContextService;
    const service = new AuthorizationService(roles, assignments, tenantContext);

    await expect(service.getAccessForUserInOrganization(USER, ORGANIZATION)).resolves.toEqual({
      roleKeys: [],
      permissions: [],
      portal: 'none',
    });
    expect(roles.find).not.toHaveBeenCalled();
  });

  it('replaces existing system role assignments with the selected role', async () => {
    const roles = {
      findOne: jest.fn().mockResolvedValue(role(CLIENT_ROLE, 'clientMember', [])),
      find: jest
        .fn()
        .mockResolvedValue([
          role(CLIENT_ROLE, 'clientMember', []),
          role(EMPLOYEE_ROLE, 'employee', []),
        ]),
    } as unknown as Repository<Role>;
    const assignments = {
      delete: jest.fn().mockResolvedValue(undefined),
      create: jest.fn((value: unknown) => value),
      save: jest.fn().mockResolvedValue(undefined),
    } as unknown as Repository<UserRoleAssignment>;
    const tenantContext = {
      getOrganizationId: jest.fn().mockReturnValue(ORGANIZATION),
    } as unknown as TenantContextService;
    const service = new AuthorizationService(roles, assignments, tenantContext);

    await service.replaceSystemRole(USER, 'clientMember');

    expect(assignments.delete).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORGANIZATION, userId: USER }),
    );
    expect(assignments.save).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORGANIZATION, userId: USER, roleId: CLIENT_ROLE }),
    );
  });

  it('reuses resolved access for the same user instead of querying again', async () => {
    const roles = {
      find: jest.fn().mockResolvedValue([role(EMPLOYEE_ROLE, 'employee', [])]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([{ userId: USER, roleId: EMPLOYEE_ROLE }]),
    } as unknown as Repository<UserRoleAssignment>;
    const service = new AuthorizationService(roles, assignments, {} as TenantContextService);

    await service.getAccessForUserInOrganization(USER, ORGANIZATION);
    const second = await service.getAccessForUserInOrganization(USER, ORGANIZATION);

    expect(second.roleKeys).toEqual(['employee']);
    expect(assignments.find).toHaveBeenCalledTimes(1);
    expect(roles.find).toHaveBeenCalledTimes(1);
  });

  it('keeps cached access separate per organization', async () => {
    const roles = {
      find: jest.fn().mockResolvedValue([role(EMPLOYEE_ROLE, 'employee', [])]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([{ userId: USER, roleId: EMPLOYEE_ROLE }]),
    } as unknown as Repository<UserRoleAssignment>;
    const service = new AuthorizationService(roles, assignments, {} as TenantContextService);

    await service.getAccessForUserInOrganization(USER, ORGANIZATION);
    await service.getAccessForUserInOrganization(USER, toId<OrganizationId>('org-2'));

    expect(assignments.find).toHaveBeenCalledTimes(2);
  });

  it('re-reads access after the user is given a different role', async () => {
    const roles = {
      findOne: jest.fn().mockResolvedValue(role(TETHR_ROLE, 'tethrHr', [])),
      find: jest
        .fn()
        .mockResolvedValueOnce([role(EMPLOYEE_ROLE, 'employee', [])])
        .mockResolvedValueOnce([role(TETHR_ROLE, 'tethrHr', [])])
        .mockResolvedValueOnce([role(TETHR_ROLE, 'tethrHr', [])]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest
        .fn()
        .mockResolvedValueOnce([{ userId: USER, roleId: EMPLOYEE_ROLE }])
        .mockResolvedValueOnce([{ userId: USER, roleId: TETHR_ROLE }]),
      delete: jest.fn().mockResolvedValue(undefined),
      create: jest.fn((value: unknown) => value),
      save: jest.fn().mockResolvedValue(undefined),
    } as unknown as Repository<UserRoleAssignment>;
    const tenantContext = {
      getOrganizationId: jest.fn().mockReturnValue(ORGANIZATION),
    } as unknown as TenantContextService;
    const service = new AuthorizationService(roles, assignments, tenantContext);

    expect((await service.getAccessForUserInOrganization(USER, ORGANIZATION)).roleKeys).toEqual([
      'employee',
    ]);
    await service.replaceSystemRole(USER, 'tethrHr');

    expect((await service.getAccessForUserInOrganization(USER, ORGANIZATION)).roleKeys).toEqual([
      'tethrHr',
    ]);
  });

  it('resolves access for many users with two queries in total', async () => {
    const OTHER_USER = toId<UserId>('user-2');
    const NO_ROLE_USER = toId<UserId>('user-3');
    const roles = {
      find: jest
        .fn()
        .mockResolvedValue([
          role(CLIENT_ROLE, 'clientAdmin', [PERMISSIONS.employeeRead]),
          role(EMPLOYEE_ROLE, 'employee', [PERMISSIONS.leaveOwnRead]),
        ]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([
        { userId: USER, roleId: CLIENT_ROLE },
        { userId: USER, roleId: EMPLOYEE_ROLE },
        { userId: OTHER_USER, roleId: EMPLOYEE_ROLE },
      ]),
    } as unknown as Repository<UserRoleAssignment>;
    const service = new AuthorizationService(roles, assignments, {} as TenantContextService);

    const access = await service.getAccessForUsersInOrganization(
      [USER, OTHER_USER, NO_ROLE_USER],
      ORGANIZATION,
    );

    expect(assignments.find).toHaveBeenCalledTimes(1);
    expect(roles.find).toHaveBeenCalledTimes(1);
    expect(access.get(USER)?.portal).toBe('client');
    expect(access.get(USER)?.roleKeys).toEqual(['clientAdmin', 'employee']);
    expect(access.get(OTHER_USER)?.roleKeys).toEqual(['employee']);
    expect(access.get(NO_ROLE_USER)).toEqual({ roleKeys: [], permissions: [], portal: 'none' });

    // The batch fills the per-user cache, so a single lookup needs no query.
    await service.getAccessForUserInOrganization(OTHER_USER, ORGANIZATION);
    expect(assignments.find).toHaveBeenCalledTimes(1);
  });

  it('only queries users missing from the cache in a batch', async () => {
    const OTHER_USER = toId<UserId>('user-2');
    const roles = {
      find: jest.fn().mockResolvedValue([role(EMPLOYEE_ROLE, 'employee', [])]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([{ userId: USER, roleId: EMPLOYEE_ROLE }]),
    } as unknown as Repository<UserRoleAssignment>;
    const service = new AuthorizationService(roles, assignments, {} as TenantContextService);

    await service.getAccessForUserInOrganization(USER, ORGANIZATION);
    await service.getAccessForUsersInOrganization([USER], ORGANIZATION);
    expect(assignments.find).toHaveBeenCalledTimes(1);

    (assignments.find as jest.Mock).mockResolvedValueOnce([]);
    const access = await service.getAccessForUsersInOrganization([USER, OTHER_USER], ORGANIZATION);
    expect(assignments.find).toHaveBeenCalledTimes(2);
    expect(access.get(USER)?.roleKeys).toEqual(['employee']);
    expect(access.get(OTHER_USER)?.portal).toBe('none');
  });

  it('lets Tethr Admin assign every V1 system role', async () => {
    const roles = {
      find: jest.fn().mockResolvedValue([role(TETHR_ROLE, 'tethrAdmin', [])]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([{ userId: USER, roleId: TETHR_ROLE }]),
    } as unknown as Repository<UserRoleAssignment>;
    const tenantContext = {
      getUserId: jest.fn().mockReturnValue(USER),
      getOrganizationId: jest.fn().mockReturnValue(ORGANIZATION),
    } as unknown as TenantContextService;
    const service = new AuthorizationService(roles, assignments, tenantContext);

    await expect(service.listAssignableSystemRoleKeys()).resolves.toEqual([
      'tethrAdmin',
      'tethrHr',
      'tethrFinance',
      'clientAdmin',
      'clientMember',
      'employee',
    ]);
    await expect(service.assertCurrentUserCanAssign('tethrHr')).resolves.toBeUndefined();
  });

  it('limits Client Admin role assignment to client member and employee access', async () => {
    const roles = {
      find: jest.fn().mockResolvedValue([role(CLIENT_ROLE, 'clientAdmin', [])]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([{ userId: USER, roleId: CLIENT_ROLE }]),
    } as unknown as Repository<UserRoleAssignment>;
    const tenantContext = {
      getUserId: jest.fn().mockReturnValue(USER),
      getOrganizationId: jest.fn().mockReturnValue(ORGANIZATION),
    } as unknown as TenantContextService;
    const service = new AuthorizationService(roles, assignments, tenantContext);

    await expect(service.listAssignableSystemRoleKeys()).resolves.toEqual([
      'clientMember',
      'employee',
    ]);
    await expect(service.assertCurrentUserCanAssign('employee')).resolves.toBeUndefined();
    await expect(service.assertCurrentUserCanAssign('tethrHr')).rejects.toThrow(
      'Your role cannot assign that workspace role',
    );
  });

  it('limits Tethr HR to issuing Employee logins', async () => {
    const roles = {
      find: jest.fn().mockResolvedValue([role(TETHR_ROLE, 'tethrHr', [])]),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest.fn().mockResolvedValue([{ userId: USER, roleId: TETHR_ROLE }]),
    } as unknown as Repository<UserRoleAssignment>;
    const tenantContext = {
      getUserId: jest.fn().mockReturnValue(USER),
      getOrganizationId: jest.fn().mockReturnValue(ORGANIZATION),
    } as unknown as TenantContextService;
    const service = new AuthorizationService(roles, assignments, tenantContext);

    await expect(service.listAssignableSystemRoleKeys()).resolves.toEqual(['employee']);
    await expect(service.assertCurrentUserCanAssign('employee')).resolves.toBeUndefined();
    for (const roleKey of ['tethrAdmin', 'tethrHr', 'tethrFinance'] as const) {
      await expect(service.assertCurrentUserCanAssign(roleKey)).rejects.toThrow(
        'Your role cannot assign that workspace role',
      );
    }
  });
});

describe('AuthorizationService.holdsOnlySystemRole', () => {
  const build = (keys: string[]) => {
    const roles = {
      find: jest.fn().mockResolvedValue(keys.map((key) => role(toId<RoleId>(`role-${key}`), key, []))),
    } as unknown as Repository<Role>;
    const assignments = {
      find: jest
        .fn()
        .mockResolvedValue(keys.map((key) => ({ userId: USER, roleId: `role-${key}` }))),
    } as unknown as Repository<UserRoleAssignment>;
    const tenantContext = {
      getOrganizationId: () => ORGANIZATION,
    } as unknown as TenantContextService;
    return new AuthorizationService(roles, assignments, tenantContext);
  };

  it('is true for a login with only that role, or none at all', async () => {
    await expect(build(['preHire']).holdsOnlySystemRole(USER, 'preHire')).resolves.toBe(true);
    await expect(build([]).holdsOnlySystemRole(USER, 'preHire')).resolves.toBe(true);
  });

  it('is false once the login holds any other role', async () => {
    await expect(
      build(['preHire', 'tethrAdmin']).holdsOnlySystemRole(USER, 'preHire'),
    ).resolves.toBe(false);
  });
});
