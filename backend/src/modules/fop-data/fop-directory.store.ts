import type { DataSource } from 'typeorm'
import type { FopBindingEmployee, FopBindingEmployeePage, VerifiedFopEmployeeBinding } from './fop-employee-binding'
import { FopIntegrationUnavailableError, FopPermissionDeniedError } from './fop-data.types'

export interface FopDirectorySnapshot {
  tenantId: string; companyId: string; scopeVersion: string; checkedAt: string
  employees: FopBindingEmployee[]; organizations: Record<string, unknown>[]
  proxy: { userId: string; username: string; employeeNumber: string }
}
/** Source directory is separate from locally administered departments and roles. */
export class FopDirectoryStore {
  constructor(private readonly db: Pick<DataSource, 'query' | 'transaction'>, private readonly scope: { tenantId: string; companyId: string }) {}
  async read(): Promise<FopDirectorySnapshot> {
    const [row] = await this.db.query('SELECT payload FROM hz_fop_directory_snapshots WHERE tenant_id=$1 AND company_id=$2', [this.scope.tenantId, this.scope.companyId])
    if (!row) throw new FopIntegrationUnavailableError('fop_employee_directory_not_synced')
    return row.payload
  }
  async list(cursor?: string, version?: string): Promise<FopBindingEmployeePage> {
    const snapshot = await this.read()
    if (!!cursor !== !!version || version && version !== snapshot.scopeVersion) throw new FopPermissionDeniedError('Directory changed; reload')
    const previous = cursor ? snapshot.employees.findIndex(r => `${r.id}:${r.membershipId}` === cursor) : -1
    if (cursor && previous < 0) throw new FopPermissionDeniedError('Invalid directory cursor')
    const items = snapshot.employees.slice(previous + 1, previous + 101), last = items[items.length - 1]
    return { items, scopeVersion: snapshot.scopeVersion, nextCursor: previous + 1 + items.length < snapshot.employees.length && last ? `${last.id}:${last.membershipId}` : null }
  }
  async verify(id: string, membershipId: string, number: string): Promise<VerifiedFopEmployeeBinding> {
    const s = await this.read(), matching = s.employees.filter(r => r.employeeNumber === number)
    if (new Set(matching.map(r => `${r.id}:${r.masterId}`)).size !== 1) throw new FopPermissionDeniedError('Employee number is missing or ambiguous', 'fop_employee_number_mismatch')
    const row = matching.find(r => r.id === id && r.membershipId === membershipId)
    if (!row || row.state !== 'active') throw new FopPermissionDeniedError('Employee is not active in the local source directory', 'fop_employee_unavailable')
    return { tenantId: s.tenantId, userId: row.id, details: { verificationKind: 'directory', employeeNumber: number, username: row.username,
      name: row.name, employeeRecordId: row.id, employeeMasterId: row.masterId, departmentId: row.departmentId, organizationId: s.companyId,
      localEmployeeId: null, localDepartmentId: null, verifiedAt: s.checkedAt } }
  }
  async publish(s: FopDirectorySnapshot): Promise<void> {
    if (s.tenantId !== this.scope.tenantId || s.companyId !== this.scope.companyId || !s.employees.length || !/^[a-f0-9]{64}$/.test(s.scopeVersion)
      || !Number.isFinite(Date.parse(s.checkedAt)) || new Set(s.employees.map(r => `${r.id}:${r.membershipId}`)).size !== s.employees.length) throw Error('invalid_directory_snapshot')
    const proxy = s.employees.find(r => r.employeeNumber === 'ID-000005' && r.username === s.proxy.username && [r.id,r.masterId].includes(s.proxy.userId) && r.state === 'active')
    if (!proxy || s.proxy.employeeNumber !== 'ID-000005') throw Error('shared_proxy_identity_mismatch')
    await this.db.transaction(async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['fop-directory:' + s.tenantId + ':' + s.companyId])
      await q.query(`INSERT INTO hz_fop_directory_snapshots(tenant_id,company_id,payload,updated_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(tenant_id,company_id) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at`, [s.tenantId,s.companyId,s,s.checkedAt])
      // A complete directory may revoke a previously selected mapping, but cannot
      // discover/reassign users by name, change local roles, or revive conflicts.
      await q.query(`UPDATE hz_fop_employee_bindings b SET enabled=false,state='disabled',last_checked_at=$3,updated_at=now()
        FROM hz_fop_connections c WHERE b.connection_id=c.id AND c.tenant_id=$1
        AND EXISTS(SELECT 1 FROM hz_fop_companies co WHERE co.connection_id=c.id AND co.source_company_id=$2)
        AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements($4::jsonb) r WHERE r->>'id'=b.person_record_id
          AND r->>'masterId'=b.employee_master_id AND r->>'employeeNumber'=b.employee_number AND r->>'state'='active')`,
        [s.tenantId,s.companyId,s.checkedAt,JSON.stringify(s.employees)])
    })
  }
}
