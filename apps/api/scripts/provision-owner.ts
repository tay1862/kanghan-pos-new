import { randomUUID } from 'node:crypto';
import { open, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { adminChange } from '@kanghan/contracts';
import { hashPassword } from 'better-auth/crypto';

const label = (value: string | undefined) => {
  const text = value?.trim();
  if (!text || text.length > 80 || /\p{Cc}/u.test(text)) {
    throw new Error('Business and branch names must be 1–80 characters without control characters.');
  }
  return text;
};

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

async function run() {
  const { values } = parseArgs({
    options: {
      business: { type: 'string' },
      branch: { type: 'string' },
      name: { type: 'string' },
      username: { type: 'string' },
      'password-file': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const { business, branch, name, username, 'password-file': passwordFile, out } = values;
  if (!business || !branch || !name || !username || !passwordFile || !out) {
    throw new Error('Provide --business, --branch, --name, --username, --password-file and --out.');
  }
  const businessName = label(business);
  const branchName = label(branch);
  const file = await open(passwordFile, 'r');
  let password: string;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 258 || (info.mode & 0o077) !== 0) {
      throw new Error('Use a private regular password file (chmod 600) with one line.');
    }
    password = (await file.readFile('utf8')).replace(/\r?\n$/, '');
    if (/\p{Cc}/u.test(password)) throw new Error('Use a single password line without control characters.');
  } finally {
    await file.close();
  }
  // Use the same username, display name and password rules as Owner-managed staff.
  const identity = adminChange.safeParse({
    action: 'staff.create',
    name,
    username,
    password,
    roles: ['STAFF'],
    stationIds: [],
  });
  if (!identity.success || identity.data.action !== 'staff.create') {
    throw new Error('Use a valid staff-style username and a strong password of 12–128 characters.');
  }

  const [user, account, organization, location] = Array.from({ length: 4 }, () => quote(randomUUID()));
  const credential = quote(await hashPassword(identity.data.password));
  const now = Date.now();
  const email = quote(`${identity.data.username}@accounts.kanghan.invalid`);
  const sql = `-- Apply this file only to a new migrated database. Keep the file private.
INSERT INTO organizations(id,name)
  SELECT ${organization},${quote(businessName)} WHERE NOT EXISTS (SELECT 1 FROM business_locations);
INSERT INTO business_locations(id,organization_id,name) VALUES(${location},${organization},${quote(branchName)});
INSERT INTO user(id,email,name,email_verified,created_at,updated_at,username,display_username)
  VALUES(${user},${email},${quote(identity.data.name)},0,${now},${now},${quote(identity.data.username)},${quote(identity.data.username)});
INSERT INTO account(id,account_id,provider_id,user_id,password,created_at,updated_at)
  VALUES(${account},${user},'credential',${user},${credential},${now},${now});
INSERT INTO memberships(location_id,user_id) VALUES(${location},${user});
INSERT INTO user_roles(location_id,user_id,role) VALUES(${location},${user},'OWNER');
`;
  await writeFile(out, sql, { flag: 'wx', mode: 0o600 });
  console.log('Created private Owner SQL for an empty, migrated database.');
}

try {
  await run();
} catch (error) {
  // Do not print arguments, SQL or passwords when filesystem and parsing errors bubble up.
  console.error(
    error instanceof Error && !('code' in error)
      ? error.message
      : 'Could not read the private password file or create new SQL.',
  );
  process.exitCode = 1;
}
