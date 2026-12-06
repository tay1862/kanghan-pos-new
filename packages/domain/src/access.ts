type Role = 'OWNER'|'STAFF'|'PRODUCTION';
type Capability = 'VIEW_TICKET'|'ADD_ORDER'|'READ_PRODUCTION'|'UPDATE_PRODUCTION'|'TAKE_PAYMENT'|'MANAGE_CHECKOUT'|'REFUND'|'SPLIT_BILL'|'READ_REPORT';
export type Membership = Readonly<{
  locationId: string;
  active: boolean;
  roles: readonly Role[];
  stationIds: readonly string[];
}>;

const permissions: Readonly<Record<Role, ReadonlySet<Capability>>> = {
  OWNER: new Set(['VIEW_TICKET','ADD_ORDER','READ_PRODUCTION','UPDATE_PRODUCTION','TAKE_PAYMENT','MANAGE_CHECKOUT','REFUND','SPLIT_BILL','READ_REPORT']),
  STAFF: new Set(['VIEW_TICKET','ADD_ORDER']),
  PRODUCTION: new Set(['READ_PRODUCTION','UPDATE_PRODUCTION']),
};

/** Pure policy only. A real API must obtain memberships from the server-side session and database, never from a request body. */
export function allows(memberships: readonly Membership[], capability: Capability,
  resource: Readonly<{locationId:string; stationId?:string}>) {
  return memberships.some(m => m.active && m.locationId === resource.locationId && m.roles.some(role => {
    if (!permissions[role].has(capability)) return false;
    if (role === 'PRODUCTION') return Boolean(resource.stationId && m.stationIds.includes(resource.stationId));
    return true;
  }));
}
