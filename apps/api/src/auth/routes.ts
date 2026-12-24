import { browserSignIn, mobileIdentity, mobileSignIn, signedSession } from '@kanghan/contracts';
import { ApiError, statement } from '../commands';
import { type C, input, json } from '../http';
import { authFor } from './config';

export function authHeaders(c: C) {
  const headers = new Headers(c.req.raw.headers);
  // Native requests and malformed bearer requests must never fall back to a browser session.
  if (headers.has('authorization') || headers.get('X-Kanghan-Client') === 'mobile') headers.delete('cookie');
  return headers;
}

export async function authHandler(c: C) {
  const auth = authFor(c.env);
  if (!auth) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
  if (c.req.header('origin') !== new URL(c.env.BETTER_AUTH_URL as string).origin)
    throw new ApiError('FORBIDDEN', 403);
  const headers = authHeaders(c);
  const mobile = headers.get('X-Kanghan-Client') === 'mobile' || headers.has('authorization');
  const browser = headers.get('X-Kanghan-Client') === 'web';
  if (mobile && browser) throw new ApiError('UNAUTHENTICATED', 401);
  if (!mobile && !browser) {
    const res = await auth.handler(c.req.raw);
    const out = new Response(res.body, res);
    out.headers.delete('set-auth-token');
    out.headers.delete('access-control-expose-headers');
    return out;
  }

  const login = c.req.path.endsWith('/sign-in/username');
  if (browser && !login) {
    const live = await auth.api.getSession({ headers });
    if (live && headers.get('X-Kanghan-Session') !== live.session.id)
      throw new ApiError('UNAUTHENTICATED', 401);
  }
  if (login) headers.delete('authorization');
  const body = login ? await input(c, mobileSignIn) : {};
  headers.delete('content-length');
  headers.set('content-type', 'application/json');
  const res = await auth.handler(
    new Request(c.req.url, { method: 'POST', headers, body: JSON.stringify(body) }),
  );
  if (res.status === 429)
    return c.json({ error: { code: 'RATE_LIMITED' }, requestId: c.get('requestId') }, 429);
  if (res.status === 401 || res.status === 400 || res.status === 422)
    throw new ApiError('UNAUTHENTICATED', 401);
  if (!res.ok) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);

  // Preserve Better Auth's HttpOnly cookies for the browser. Send its session ID separately
  // so an open tab cannot silently perform actions using a later sign-in in another tab.
  if (browser) {
    const cookies = res.headers.getSetCookie();
    if (login) {
      const cookie = cookies.map((value) => value.split(';', 1)[0]).join('; ');
      const live = await auth.api.getSession({ headers: new Headers({ cookie }) });
      if (!live) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
      for (const value of cookies) c.header('Set-Cookie', value, { append: true });
      return json(c, browserSignIn.parse({ sessionId: live.session.id }));
    }
    if (await auth.api.getSession({ headers })) throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
    for (const value of cookies) c.header('Set-Cookie', value, { append: true });
  } else if (login) {
    c.header('set-auth-token', signedSession.parse(res.headers.get('set-auth-token')));
  } else if (await auth.api.getSession({ headers })) {
    // Better Auth can acknowledge cookie removal even if the backing delete failed.
    throw new ApiError('DEPENDENCY_UNAVAILABLE', 503);
  }
  return json(c, { ok: true });
}

export async function currentUser(c: C) {
  const row = await statement(
    c.get('db'),
    `
    SELECT u.id AS userId, u.name AS displayName,
      (SELECT json_group_array(json_object('locationId',r.location_id,'locationName',l.name,'role',r.role)
        ORDER BY r.location_id,r.role) FROM active_roles r JOIN business_locations l ON l.id=r.location_id
        WHERE r.user_id=u.id) AS roles,
      (SELECT json_group_array(json_object('locationId',a.location_id,'stationId',a.station_id,'stationName',s.name)
        ORDER BY a.location_id,a.station_id) FROM active_station_users a
        JOIN stations s ON s.id=a.station_id AND s.location_id=a.location_id WHERE a.user_id=u.id) AS stations
    FROM user u JOIN session x ON x.user_id=u.id
    WHERE u.id=? AND x.id=? AND x.expires_at>?`,
    c.get('actor'),
    c.get('session'),
    Date.now(),
  ).first<{ userId: string; displayName: string; roles: string; stations: string }>();
  if (!row) throw new ApiError('UNAUTHENTICATED', 401);
  return json(
    c,
    mobileIdentity.parse({ ...row, roles: JSON.parse(row.roles), stations: JSON.parse(row.stations) }),
  );
}
