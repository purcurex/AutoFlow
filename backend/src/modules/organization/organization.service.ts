import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { FOP_DATA_PROVIDER, FopDataProvider } from '../fop-data/fop-data.types'
import type { VerifiedFopEmployeeBinding } from '../fop-data/fop-employee-binding'
import { FOP_EMPLOYEE_BINDER } from '../fop-data/fop-employee-binding'
import type { FopAccountBindingService } from '../users/fop-account-binding.service'
import { randomUUID } from 'crypto'
import * as bcrypt from 'bcrypt'
import { DataSource, EntityManager, In, IsNull, Not } from 'typeorm'
import { User, UserRole } from '../users/user.entity'
import { OrganizationNodeEntity } from './organization-node.entity'
import { OrganizationEmployeeEntity } from './organization-employee.entity'
import { ORGANIZATION_EMPLOYEE_SEEDS, ORGANIZATION_NODE_SEEDS } from './organization.seed'
import type { OrganizationWorkspace } from './organization.types'
import type { CreateEmployeeAccountDto, CreateOrganizationEmployeeDto, CreateOrganizationNodeDto, EmployeeProfileDto, UpdateEmployeeAccountDto, UpdateOrganizationEmployeeDto, UpdateOrganizationNodeDto } from './organization.dto'

@Injectable()
export class OrganizationService {
  constructor(private readonly dataSource: DataSource, @Optional() private readonly modules?: ModuleRef) {}

  /** 真实金蝶模式禁止绕过人员验证直接保存裸ID；原有演示绑定契约保持可用。 */
  private requireVerifiedBinding(input: { tenantId: string | null; userId: string | null } | null | undefined, current?: User) {
    if (!input?.tenantId && !input?.userId) return
    const provider = this.modules?.get<FopDataProvider>(FOP_DATA_PROVIDER, { strict: false })
    if (provider?.supportsEmployeeBinding && !(current?.fopBindingDetails && input.tenantId === current.fopTenantId && input.userId === current.fopUserId)) {
      throw new BadRequestException('请在账号资料中选择并验证金蝶员工，不支持直接填写金蝶身份ID')
    }
  }

  /** Internal demo-provider entrypoint; never exposed directly to HTTP callers. */
  getWorkspace(ownerUserId: string): Promise<OrganizationWorkspace> {
    return this.withWorkspace(ownerUserId, async () => undefined, false)
  }

  getManagementWorkspace(ownerUserId: string): Promise<OrganizationWorkspace> {
    return this.withWorkspace(ownerUserId, async () => undefined)
  }

  createNode(ownerUserId: string, dto: CreateOrganizationNodeDto) {
    return this.withWorkspace(ownerUserId, async (manager, ownerUserId) => {
      await this.requireNode(manager, ownerUserId, dto.parentId)
      await manager.getRepository(OrganizationNodeEntity).insert({
        ownerUserId, parentId: dto.parentId, name: dto.name, kind: 'department', sortOrder: dto.sortOrder ?? 0,
      })
    })
  }

  updateNode(ownerUserId: string, id: string, dto: UpdateOrganizationNodeDto) {
    return this.withWorkspace(ownerUserId, async (manager, ownerUserId) => {
      const node = await this.requireNode(manager, ownerUserId, id)
      const changes: Partial<Pick<OrganizationNodeEntity, 'name' | 'parentId' | 'sortOrder'>> = {}
      if (dto.name !== undefined) changes.name = dto.name
      if (dto.sortOrder !== undefined) changes.sortOrder = dto.sortOrder
      if (dto.parentId !== undefined && dto.parentId !== node.parentId) {
        if (node.kind === 'organization') throw new ConflictException('The root organization cannot be reparented')
        let ancestor: OrganizationNodeEntity | null = await this.requireNode(manager, ownerUserId, dto.parentId)
        const seen = new Set<string>()
        while (ancestor) {
          if (ancestor.id === node.id || seen.has(ancestor.id)) throw new ConflictException('A department cannot be moved beneath itself or its descendants')
          seen.add(ancestor.id)
          ancestor = ancestor.parentId ? await this.requireNode(manager, ownerUserId, ancestor.parentId) : null
        }
        changes.parentId = dto.parentId
      }
      if (Object.keys(changes).length) await manager.getRepository(OrganizationNodeEntity).update({ id, ownerUserId }, changes)
    })
  }

  deleteNode(ownerUserId: string, id: string) {
    return this.withWorkspace(ownerUserId, async (manager, ownerUserId) => {
      const node = await this.requireNode(manager, ownerUserId, id)
      if (node.kind === 'organization') throw new ConflictException('The root organization cannot be deleted')
      if (await manager.getRepository(OrganizationNodeEntity).existsBy({ ownerUserId, parentId: id })
        || await manager.getRepository(OrganizationEmployeeEntity).existsBy({ ownerUserId, departmentId: id })) {
        throw new ConflictException('Move all child departments and employees before deleting this department')
      }
      await manager.getRepository(OrganizationNodeEntity).delete({ id, ownerUserId })
    })
  }

  assignEmployee(ownerUserId: string, id: string, departmentId: string) {
    return this.withWorkspace(ownerUserId, async (manager, ownerUserId) => {
      const employee = await manager.getRepository(OrganizationEmployeeEntity).findOneBy({ id, ownerUserId, archivedAt: IsNull() })
      if (!employee) throw new NotFoundException('Employee not found')
      const department = await this.requireNode(manager, ownerUserId, departmentId)
      if (department.kind !== 'department') throw new ConflictException('Employees must be assigned to a department')
      await manager.getRepository(OrganizationEmployeeEntity).update({ id, ownerUserId }, { departmentId })
      // Only track a local personal assignment; never rewrite manager scopes or FOP mappings.
      if (employee.accountId) await manager.getRepository(User).update({ id: employee.accountId, businessRole: 'salesperson', businessEmployeeId: id, businessDepartmentId: employee.departmentId }, { businessDepartmentId: departmentId })
    })
  }

  async createEmployee(actorId: string, dto: CreateOrganizationEmployeeDto, sessionVersion?: number) {
    const verified = await this.verifyNewAccountBinding(actorId, dto.account, sessionVersion)
    return this.withWorkspace(actorId, async (manager, ownerUserId) => {
      const employee = await this.insertEmployee(manager, ownerUserId, dto)
      if (dto.account) await this.openAccount(manager, employee, dto.account, verified)
    }, true, verified?.actorSessionVersion)
  }

  async createEmployeeAccount(actorId: string, id: string, dto: CreateEmployeeAccountDto, sessionVersion?: number) {
    const verified = await this.verifyNewAccountBinding(actorId, dto, sessionVersion)
    return this.withWorkspace(actorId, async (manager, ownerUserId) => {
      const employee = await manager.getRepository(OrganizationEmployeeEntity).findOneBy({ id, ownerUserId, archivedAt: IsNull() })
      if (!employee) throw new NotFoundException('Employee not found')
      await this.openAccount(manager, employee, dto, verified)
    }, true, verified?.actorSessionVersion)
  }

  private async insertEmployee(manager: EntityManager, ownerUserId: string, dto: UpdateOrganizationEmployeeDto) {
    const department = await this.requireNode(manager, ownerUserId, dto.departmentId)
    if (department.kind !== 'department') throw new ConflictException('请选择员工所属部门，不能选择根组织')
    const repository = manager.getRepository(OrganizationEmployeeEntity)
    await this.requireUniqueEmployee(manager, ownerUserId, dto)
    return repository.save(repository.create({ ownerUserId, name: dto.name, code: dto.code, email: dto.email, jobTitle: dto.jobTitle ?? '', phone: dto.phone ?? '', departmentId: dto.departmentId, workbenchRoles: dto.workbenchRoles, accountId: null, archivedAt: null }))
  }

  private async requireUniqueEmployee(manager: EntityManager, ownerUserId: string, dto: EmployeeProfileDto, exceptId?: string) {
    const matches = await manager.getRepository(OrganizationEmployeeEntity).find({ where: [{ ownerUserId, code: dto.code }, { ownerUserId, email: dto.email }] })
    if (matches.some(row => row.id !== exceptId)) throw new ConflictException('员工编号或邮箱已存在（含已删除成员），请核对后重试')
  }

  updateEmployee(actorId: string, id: string, dto: UpdateOrganizationEmployeeDto) {
    return this.withWorkspace(actorId, async (manager, ownerUserId) => {
      const employees = manager.getRepository(OrganizationEmployeeEntity)
      const employee = await employees.findOneBy({ id, ownerUserId, archivedAt: IsNull() })
      if (!employee) throw new NotFoundException('Employee not found')
      const department = await this.requireNode(manager, ownerUserId, dto.departmentId)
      if (department.kind !== 'department') throw new ConflictException('请选择员工所属部门')
      await this.requireUniqueEmployee(manager, ownerUserId, dto, id)
      if (employee.accountId) {
        await this.requireUniqueAccount(manager, employee.accountId, dto.email)
        await manager.getRepository(User).update(employee.accountId, { email: dto.email })
        await manager.getRepository(User).update({ id: employee.accountId, businessRole: 'salesperson', businessEmployeeId: id, businessDepartmentId: employee.departmentId }, { businessDepartmentId: dto.departmentId })
      }
      await employees.update(id, { name: dto.name, code: dto.code, email: dto.email, jobTitle: dto.jobTitle ?? '', phone: dto.phone ?? '', departmentId: dto.departmentId, workbenchRoles: dto.workbenchRoles })
    })
  }

  importEmployees(actorId: string, departmentId: string, employees: EmployeeProfileDto[]) {
    return this.withWorkspace(actorId, async (manager, ownerUserId) => {
      for (const row of employees) await this.insertEmployee(manager, ownerUserId, { ...row, departmentId, workbenchRoles: [] })
    })
  }

  async validateImportPreview(actorId: string, departmentId: string, preview: { employees: EmployeeProfileDto[]; rowNumbers: number[]; errors: { row: number; message: string }[] }) {
    await this.withWorkspace(actorId, async (manager, ownerUserId) => {
      const department = await this.requireNode(manager, ownerUserId, departmentId)
      if (department.kind !== 'department') throw new ConflictException('请选择员工所属部门')
      if (!preview.employees.length) return
      const existing = await manager.getRepository(OrganizationEmployeeEntity).find({ where: [{ ownerUserId, code: In(preview.employees.map(row => row.code)) }, { ownerUserId, email: In(preview.employees.map(row => row.email)) }] })
      for (const [index, row] of preview.employees.entries()) if (existing.some(employee => employee.code === row.code || employee.email === row.email)) preview.errors.push({ row: preview.rowNumbers[index], message: '该员工编号或邮箱已存在（含已删除成员），请核对后修改文件' })
    })
    return preview
  }

  removeEmployees(actorId: string, ids: string[]) {
    return this.withWorkspace(actorId, async (manager, ownerUserId) => {
      const employees = manager.getRepository(OrganizationEmployeeEntity)
      const rows = await employees.find({ where: { id: In(ids), ownerUserId, archivedAt: IsNull() } })
      if (rows.length !== ids.length) throw new NotFoundException('部分成员不存在或已删除，请刷新清单')
      for (const employee of rows) {
        if (employee.accountId) {
          const user = await manager.getRepository(User).findOneBy({ id: employee.accountId })
          if (user?.id === actorId || user?.role === UserRole.ADMIN) throw new ConflictException('不能删除本人或系统管理员成员，请先由其他管理员调整权限')
          if (user) await manager.getRepository(User).update(user.id, { accountDisabled: true, sessionVersion: () => 'session_version + 1' })
        }
      }
      await employees.update({ id: In(ids), ownerUserId }, { archivedAt: new Date() })
    })
  }

  async getAccount(actorId: string, id: string) {
    let result: ReturnType<OrganizationService['accountDetails']> | undefined
    await this.withWorkspace(actorId, async (manager, ownerUserId) => { result = this.accountDetails(await this.requireEditableAccount(manager, ownerUserId, id)) })
    return result!
  }

  async updateAccount(actorId: string, id: string, dto: UpdateEmployeeAccountDto) {
    let result: ReturnType<OrganizationService['accountDetails']> | undefined
    await this.withWorkspace(actorId, async (manager, ownerUserId) => {
      const account = await this.requireEditableAccount(manager, ownerUserId, id)
      this.requireVerifiedBinding(dto.fopBinding, account)
      const employee = await manager.getRepository(OrganizationEmployeeEntity).findOneBy({ accountId: id })
      await this.requireUniqueAccount(manager, id, dto.email, dto.username)
      if (employee) {
        await this.requireUniqueEmployee(manager, ownerUserId, { ...employee, email: dto.email }, employee.id)
        await manager.getRepository(OrganizationEmployeeEntity).update(employee.id, { email: dto.email })
      }
      const changes: Partial<Pick<User, 'email' | 'username' | 'password' | 'sessionVersion' | 'fopTenantId' | 'fopUserId' | 'fopBindingDetails'>> = { email: dto.email, username: dto.username }
      if (dto.password !== undefined) { changes.password = await bcrypt.hash(dto.password, 10); changes.sessionVersion = account.sessionVersion + 1 }
      if (dto.fopBinding !== undefined) { changes.fopTenantId = dto.fopBinding?.tenantId ?? null; changes.fopUserId = dto.fopBinding?.userId ?? null }
      if (dto.fopBinding !== undefined && !dto.fopBinding?.tenantId) changes.fopBindingDetails = null
      if (dto.fopBinding !== undefined && !dto.fopBinding?.tenantId && (account.fopTenantId || account.fopUserId)) changes.sessionVersion = account.sessionVersion + 1
      await manager.getRepository(User).update(id, changes)
      if (changes.fopBindingDetails === null && account.fopBindingDetails?.verificationKind === 'directory') await manager.query(
        "UPDATE hz_fop_employee_bindings SET enabled=false,state='disabled',updated_at=now() WHERE local_account_id=$1", [id])
      result = this.accountDetails({ ...account, ...changes })
    })
    return result!
  }

  private async persistDirectoryBinding(manager: EntityManager, ownerUserId: string, accountId: string,
    verified: VerifiedFopEmployeeBinding, details: VerifiedFopEmployeeBinding['details']) {
    const connections = await manager.query(`SELECT c.id FROM hz_fop_connections c JOIN hz_fop_companies co ON co.connection_id=c.id
      WHERE c.workspace_owner_id=$1 AND c.tenant_id=$2 AND co.source_company_id=$3`, [ownerUserId, verified.tenantId, details.organizationId])
    const account = await manager.getRepository(User).findOneBy({ id: accountId })
    if (connections.length !== 1 || !details.localEmployeeId && account?.role !== UserRole.ADMIN) throw new ConflictException('请先完成公司连接与本地员工关联')
    // Hold the directory row while committing the mapping; a concurrent refresh
    // cannot invalidate the selection between validation and persistence.
    const [snapshot] = await manager.query('SELECT payload FROM hz_fop_directory_snapshots WHERE tenant_id=$1 AND company_id=$2 FOR SHARE', [verified.tenantId, details.organizationId])
    if (!snapshot?.payload.employees.some((r: any) => r.id === details.employeeRecordId && r.masterId === details.employeeMasterId
      && r.employeeNumber === details.employeeNumber && r.state === 'active')) throw new ConflictException('员工目录已变化，请重新选择')
    await manager.query(`INSERT INTO hz_fop_employee_bindings(id,connection_id,local_account_id,person_record_id,employee_master_id,
      employee_number,username,auth_user_id,display_name,state,enabled,directory_verified_at,last_checked_at,evidence)
      VALUES($1,$2,$3,$4,$5,$6,$7,NULL,$8,'directory_verified',true,$9,$9,$10)
      ON CONFLICT(connection_id,local_account_id) DO UPDATE SET person_record_id=excluded.person_record_id,
      employee_master_id=excluded.employee_master_id,employee_number=excluded.employee_number,username=excluded.username,
      auth_user_id=NULL,display_name=excluded.display_name,state='directory_verified',enabled=true,
      directory_verified_at=excluded.directory_verified_at,identity_verified_at=NULL,last_checked_at=excluded.last_checked_at,
      evidence=excluded.evidence,updated_at=now()`, [randomUUID(),connections[0].id,accountId,details.employeeRecordId,
      details.employeeMasterId,details.employeeNumber,details.username,details.name,details.verifiedAt,
      { source:'shared_proxy_directory', workspaceOwnerId:ownerUserId, tenantId:verified.tenantId, companyId:details.organizationId,
        localEmployeeId:details.localEmployeeId, selectedFopUserId:verified.userId, authenticationProxyVerified:false,
        scopeVersion:snapshot.payload.scopeVersion }])
  }

  private accountDetails(user: User) { return { id: user.id, email: user.email, username: user.username, fopBinding: user.fopTenantId && user.fopUserId ? { tenantId: user.fopTenantId, userId: user.fopUserId } : null,
    fopBindingDetails: user.fopBindingDetails ?? null, sessionVersion: user.sessionVersion } }

  /** 平台验证完成后在短事务内复核管理员、目录归属及原绑定，再原子写入可信映射。 */
  async setVerifiedFopBinding(actorId: string, id: string, verified: VerifiedFopEmployeeBinding, expected: { tenantId: string; userId: string } | null, expectedVersion: number) {
    let result: ReturnType<OrganizationService['accountDetails']> | undefined
    await this.withWorkspace(actorId, async (manager, ownerUserId) => {
      const account = await this.requireEditableAccount(manager, ownerUserId, id)
      if ((account.fopTenantId ?? null) !== (expected?.tenantId ?? null) || (account.fopUserId ?? null) !== (expected?.userId ?? null)
        || account.sessionVersion !== expectedVersion) throw new ConflictException('账号绑定或会话已变化，请刷新后重新验证')
      const employee = await manager.getRepository(OrganizationEmployeeEntity).findOneBy({ accountId: id, archivedAt: IsNull() })
      const details = { ...verified.details, localEmployeeId: employee?.id ?? null, localDepartmentId: employee?.departmentId ?? null }
      const changes = { fopTenantId: verified.tenantId, fopUserId: verified.userId, fopBindingDetails: details,
        // 本地业务范围只来自本地成员；FOP任职部门仅作验证记录，不推导组织归属。
        businessEmployeeId: account.businessEmployeeId ?? employee?.id ?? null,
        businessDepartmentId: account.businessDepartmentId ?? employee?.departmentId ?? null,
        sessionVersion: account.sessionVersion + 1 }
      await manager.getRepository(User).update(id, changes)
      if (details.verificationKind === 'directory') await this.persistDirectoryBinding(manager, ownerUserId, id, verified, details)
      result = this.accountDetails({ ...account, ...changes })
    }, true, verified.actorSessionVersion)
    return result!
  }

  private async requireEditableAccount(manager: EntityManager, ownerUserId: string, id: string) {
    const user = await manager.getRepository(User).findOneBy({ id, accountDisabled: false })
    if (!user) throw new NotFoundException('Account not found')
    const employee = await manager.getRepository(OrganizationEmployeeEntity).findOneBy({ accountId: id })
    if (employee && (employee.ownerUserId !== ownerUserId || employee.archivedAt)) throw new NotFoundException('Account not found in this directory')
    return user
  }

  /** 解绑也在管理员及目录锁内处理，并撤销旧身份的登录会话，避免解绑后继续复用旧业务身份。 */
  async clearVerifiedFopBinding(actorId: string, id: string, sessionVersion?: number) {
    let result: ReturnType<OrganizationService['accountDetails']> | undefined
    await this.withWorkspace(actorId, async (manager, ownerUserId) => {
      const account = await this.requireEditableAccount(manager, ownerUserId, id)
      const changes = { fopTenantId: null, fopUserId: null, fopBindingDetails: null,
        sessionVersion: account.sessionVersion + (account.fopTenantId || account.fopUserId ? 1 : 0) }
      await manager.getRepository(User).update(id, changes)
      if (account.fopBindingDetails?.verificationKind === 'directory') await manager.query(
        "UPDATE hz_fop_employee_bindings SET enabled=false,state='disabled',updated_at=now() WHERE local_account_id=$1", [id])
      result = this.accountDetails({ ...account, ...changes })
    }, true, sessionVersion)
    return result!
  }

  private async requireUniqueAccount(manager: EntityManager, id: string, email: string, username?: string) {
    const query = manager.getRepository(User).createQueryBuilder('u').where('u.id <> :id', { id })
    query.andWhere(username ? '(LOWER(u.email) = :email OR u.username = :username)' : 'LOWER(u.email) = :email', { email, username })
    if (await query.getExists()) throw new ConflictException('邮箱或登录名称已存在')
  }

  /** 开通账号前完成同一套可信验证；验证与网络等待均不占用本地组织事务锁。 */
  private async verifyNewAccountBinding(actorId: string, dto?: CreateEmployeeAccountDto | null, sessionVersion?: number): Promise<VerifiedFopEmployeeBinding | undefined> {
    if (!dto?.kingdeeEmployee) return undefined
    if (dto.fopBinding || !this.modules) throw new BadRequestException('请选择唯一的金蝶员工绑定方式')
    return this.modules.get<FopAccountBindingService>(FOP_EMPLOYEE_BINDER, { strict: false }).verify(actorId, dto.kingdeeEmployee, sessionVersion)
  }

  private async openAccount(manager: EntityManager, employee: OrganizationEmployeeEntity, dto: CreateEmployeeAccountDto, verified?: VerifiedFopEmployeeBinding) {
    this.requireVerifiedBinding(dto.fopBinding)
    if (employee.accountId) throw new ConflictException('该员工已开通登录账号')
    const users = manager.getRepository(User)
    const email = employee.email.trim().toLowerCase()
    if (await users.createQueryBuilder('account').where('LOWER(account.email) = :email OR account.username = :username', { email, username: dto.username }).getExists()) throw new ConflictException('邮箱或登录名称已存在，请核对现有账号')
    const binding = verified ?? dto.fopBinding
    const account = await users.save(users.create({ email, username: dto.username, password: await bcrypt.hash(dto.password, 10), role: UserRole.USER,
      workbenchRoles: [...employee.workbenchRoles], chartPermissions: [], businessRole: 'salesperson', businessEmployeeId: employee.id, businessDepartmentId: employee.departmentId,
      fopTenantId: binding?.tenantId ?? null, fopUserId: binding?.userId ?? null,
      fopBindingDetails: verified ? { ...verified.details, localEmployeeId: employee.id, localDepartmentId: employee.departmentId } : null }))
    await manager.getRepository(OrganizationEmployeeEntity).update({ id: employee.id, ownerUserId: employee.ownerUserId }, { accountId: account.id, email })
    if (verified?.details.verificationKind === 'directory') await this.persistDirectoryBinding(manager, employee.ownerUserId, account.id,
      verified, { ...verified.details, localEmployeeId: employee.id, localDepartmentId: employee.departmentId })
  }

  private async requireNode(manager: EntityManager, ownerUserId: string, id: string) {
    const node = await manager.getRepository(OrganizationNodeEntity).findOneBy({ id, ownerUserId })
    if (!node) throw new NotFoundException('Organization node not found')
    return node
  }

  private withWorkspace(actorId: string, change: (manager: EntityManager, ownerUserId: string) => Promise<void>, requiresAdmin = true, expectedSessionVersion?: number): Promise<OrganizationWorkspace> {
    return this.dataSource.transaction(async (manager) => {
      if (requiresAdmin) await manager.query("SELECT pg_advisory_xact_lock(hashtextextended('autoflow:management-roles', 0))")
      const account = await manager.getRepository(User).findOneBy({ id: actorId })
      if (!account || account.accountDisabled) throw new UnauthorizedException('Account no longer exists or is disabled')
      if (expectedSessionVersion !== undefined && account.sessionVersion !== expectedSessionVersion) throw new UnauthorizedException('管理员会话已失效，请重新登录')
      const canEdit = account.role === UserRole.ADMIN
      if (requiresAdmin && !canEdit) throw new ForbiddenException('System administrator access is required for organization management')
      const employee = await manager.getRepository(OrganizationEmployeeEntity).findOneBy({ accountId: actorId })
      const ownerUserId = employee?.ownerUserId ?? account.organizationWorkspaceOwnerId ?? actorId
      // Seed and all mutations use the same lock. This serializes reciprocal moves,
      // move/delete races and first-GET creation without locking other accounts.
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`autoflow:organization:${ownerUserId}`])
      if (!await manager.getRepository(OrganizationNodeEntity).existsBy({ ownerUserId })) await this.seed(manager, ownerUserId)
      await change(manager, ownerUserId)
      const nodes = await manager.getRepository(OrganizationNodeEntity).find({ where: { ownerUserId }, order: { sortOrder: 'ASC', id: 'ASC' } })
      const archived = requiresAdmin ? await manager.getRepository(OrganizationEmployeeEntity).find({ select: { departmentId: true }, where: { ownerUserId, archivedAt: Not(IsNull()) } }) : []
      const employees = await manager.getRepository(OrganizationEmployeeEntity).find({ where: { ownerUserId, ...(requiresAdmin ? { archivedAt: IsNull() } : {}) }, order: { code: 'ASC', id: 'ASC' } })
      return {
        source: 'mock' as const, canEdit,
        nodes: nodes.map(({ id, parentId, name, kind, sortOrder }) => ({ id, parentId, name, kind, sortOrder, archivedEmployeeCount: archived.filter(employee => employee.departmentId === id).length })),
        employees: employees.map(({ id, name, code, email, departmentId, workbenchRoles, accountId, jobTitle, phone, archivedAt, directoryProfile }) => ({ id, name, code, email, departmentId, workbenchRoles, accountId, jobTitle, phone, archivedAt: archivedAt?.toISOString() ?? null,
          ...(!requiresAdmin && directoryProfile ? { salesOwner: /\/营销中心\/业务[一二三四]部(?:\/|$)|\/(合作伙伴|外部伙伴)(?:\/|$)/.test(directoryProfile.departmentPaths[0] ?? '') } : {}),
          ...(requiresAdmin && directoryProfile ? { directoryProfile } : {}) })),
      }
    }).catch(error => {
      if ((error as { driverError?: { code?: string } }).driverError?.code === '23505') throw new ConflictException('员工编号、邮箱、登录名称或 FOP 用户已被使用，请核对后重试')
      throw error
    })
  }

  private async seed(manager: EntityManager, ownerUserId: string) {
    const ids = new Map(ORGANIZATION_NODE_SEEDS.map((node) => [node.key as string, randomUUID()]))
    // Parent definitions precede children, so FK validation also succeeds per row.
    for (const [sortOrder, node] of ORGANIZATION_NODE_SEEDS.entries()) {
      await manager.getRepository(OrganizationNodeEntity).insert({
        id: ids.get(node.key), ownerUserId, parentId: node.parent ? ids.get(node.parent)! : null,
        name: node.name, kind: node.parent ? 'department' : 'organization', sortOrder,
      })
    }
    await manager.getRepository(OrganizationEmployeeEntity).insert(ORGANIZATION_EMPLOYEE_SEEDS.map((employee) => {
      const code = employee.code
      return { ownerUserId, name: employee.name, code, email: `${code.toLowerCase()}@hyperzone.example`, departmentId: ids.get(employee.department)!, workbenchRoles: employee.roles }
    }))
  }
}
