import type { DataSource, EntityManager } from 'typeorm'
export interface CrmOwnership {
 userId:string; ownerName:string; departmentId:string|null; departmentName:string|null
}
// Names are resolved from the local directory; ownership remains the persisted account ID.
// One batch query per page, never a FOP request or a name copied from an import file.
export async function readCrmOwnership(store:Pick<DataSource|EntityManager,'query'>, userIds:string[]) {
 const ids=[...new Set(userIds.filter(Boolean))]
 if(!ids.length)return new Map<string,CrmOwnership>()
 const rows:CrmOwnership[]=await store.query(`SELECT u.id AS "userId",COALESCE(NULLIF(e.name,''),u.username) AS "ownerName",
 d.id AS "departmentId",d.name AS "departmentName"
 FROM users u LEFT JOIN LATERAL (
 SELECT e.name,e.department_id,e.owner_user_id FROM organization_employees e
 WHERE e.account_id=u.id AND e.archived_at IS NULL
 ORDER BY e.created_at DESC,e.id LIMIT 1
 ) e ON true LEFT JOIN organization_nodes d
 ON d.id::text=COALESCE(e.department_id::text,u.business_department_id)
 AND d.owner_user_id=COALESCE(e.owner_user_id,u.organization_workspace_owner_id,u.id)
 WHERE u.id=ANY($1::uuid[])`,[ids])
 return new Map(rows.map(row=>[row.userId,row]))
}

export const CRM_BUSINESS_DEPARTMENTS=['业务一部','业务二部','业务三部','业务四部'] as const
/** Directory input must already be limited to authorized account IDs. */
export function matchCrmOwners(directory:Map<string,CrmOwnership>, filter:{search?:string;department?:string}) {
 const needle=filter.search?.trim().toLocaleLowerCase()
 return [...directory.values()].filter(row=>(!filter.department||row.departmentName===filter.department)&&(!needle||row.ownerName.toLocaleLowerCase().includes(needle))).map(row=>row.userId)
}
