import { adminChange, type AdminEntry, type StaffChange } from '@kanghan/contracts';
import { useState } from 'react';
import { View } from 'react-native';
import type { StationEntry } from './catalog-form';
import { Button, Choices, Feedback, Field, Label, Review, Title, row } from './controls';
import type { AdminLabels } from './labels';

export type StaffEntry = Extract<AdminEntry, { kind: 'staff' }>;
type StaffRole = StaffEntry['roles'][number];

export function StaffForm({
  t,
  item,
  stations,
  busy,
  save,
  close,
  inspect,
}: {
  t: AdminLabels;
  item?: StaffEntry;
  stations: StationEntry[];
  busy: boolean;
  save: (change: StaffChange) => void;
  close: () => void;
  inspect: () => void;
}) {
  const [name, setName] = useState(item?.name ?? '');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [roles, setRoles] = useState<StaffRole[]>(item?.roles ?? ['STAFF']);
  const [assigned, assign] = useState(item?.stationIds ?? []);
  const [enabled, setEnabled] = useState(item?.active ?? true);
  const [reset, setReset] = useState(false);
  const [review, setReview] = useState(false);
  const [problem, setProblem] = useState<'invalid' | 'invalidPassword' | 'stationsRequired'>();
  const username = item?.username ?? user.trim().toLowerCase();
  const credential = reset || !item;
  const producing = roles.includes('PRODUCTION');
  const assignments = { roles, stationIds: producing ? assigned : [] };

  function proceed(commit: boolean) {
    const data =
      reset && item
        ? { action: 'staff.reset', id: item.id, expectedVersion: item.version, password }
        : item
          ? {
              action: 'staff.update',
              id: item.id,
              expectedVersion: item.version,
              active: enabled,
              name,
              ...assignments,
            }
          : { action: 'staff.create', username, name, password, ...assignments };
    if (
      credential &&
      (password !== repeat || password.length < 12 || (username && password.toLowerCase().includes(username)))
    ) {
      setProblem('invalidPassword');
      return;
    }
    if (!reset && producing && !assigned.length) {
      setProblem('stationsRequired');
      return;
    }
    const parsed = adminChange.safeParse(data);
    if (
      !parsed.success ||
      !(
        parsed.data.action === 'staff.create' ||
        parsed.data.action === 'staff.update' ||
        parsed.data.action === 'staff.reset'
      )
    ) {
      setProblem('invalid');
      return;
    }
    setProblem(undefined);
    if (commit) {
      setPassword('');
      setRepeat('');
      setReview(false);
      save(parsed.data);
    } else {
      setReview(true);
      inspect();
    }
  }

  function toggleRole(role: StaffRole) {
    setRoles((current) => (current.includes(role) ? current.filter((r) => r !== role) : [...current, role]));
    if (role === 'PRODUCTION' && producing) assign([]);
  }

  if (review) {
    const facts: [string, string][] = [[t.username, username]];
    if (!reset) {
      // Show the approved transition, not merely the proposed value. An empty
      // station list is material when revoking production access.
      const roleText = (values: StaffRole[]) =>
        values.map((role) => (role === 'STAFF' ? t.staffRole : t.productionRole)).join(' · ') || t.none;
      const stationText = (values: string[]) =>
        values.map((id) => stations.find((station) => station.id === id)?.name ?? id).join(' · ') || t.none;
      const add = (label: string, next: string, prior?: string) => {
        if (prior !== undefined) facts.push([`${label} · ${t.before}`, prior]);
        facts.push([prior === undefined ? label : `${label} · ${t.after}`, next]);
      };
      add(t.staff, roleText(roles), item ? roleText(item.roles) : undefined);
      if (producing || item?.roles.includes('PRODUCTION'))
        add(t.assignments, stationText(assignments.stationIds), item ? stationText(item.stationIds) : undefined);
      if (item) add(t.status, enabled ? t.active : t.inactive, item.active ? t.active : t.inactive);
    }
    return (
      <Review
        t={t}
        heading={reset ? t.reset : name.trim()}
        facts={facts}
        warn={item ? t.accountHint : undefined}
        busy={busy}
        cancel={() => setReview(false)}
        confirm={() => proceed(true)}
      />
    );
  }

  return (
    <View testID="admin-editor" style={{ gap: 14 }}>
      <Title>{reset ? t.reset : item ? t.editStaff : t.newStaff}</Title>
      {item ? (
        <Label tone="muted">{item.username}</Label>
      ) : (
        <Field
          id="admin-username"
          label={t.username}
          value={user}
          change={setUser}
          max={30}
          editable={!busy}
        />
      )}
      {!reset ? (
        <>
          <Field id="admin-name" label={t.name} value={name} change={setName} max={80} editable={!busy} />
          <View style={row}>
            <Button
              id="admin-role-staff"
              toggle
              label={t.staffRole}
              selected={roles.includes('STAFF')}
              disabled={busy}
              press={() => toggleRole('STAFF')}
            />
            <Button
              id="admin-role-production"
              toggle
              label={t.productionRole}
              selected={producing}
              disabled={busy}
              press={() => toggleRole('PRODUCTION')}
            />
          </View>
          {producing ? (
            <Choices label={t.assignments}>
              {stations
                .filter((station) => station.active || assigned.includes(station.id))
                .map((station) => (
                  <Button
                    key={station.id}
                    id={`admin-assign-${station.id}`}
                    toggle
                    label={station.name + (!station.active ? ` · ${t.inactive}` : '')}
                    selected={assigned.includes(station.id)}
                    disabled={busy || (!station.active && !assigned.includes(station.id))}
                    press={() =>
                      assign((current) =>
                        current.includes(station.id)
                          ? current.filter((id) => id !== station.id)
                          : [...current, station.id],
                      )
                    }
                  />
                ))}
              {!stations.some((station) => station.active) ? (
                <Label tone="muted">{t.nothingToChoose}</Label>
              ) : null}
            </Choices>
          ) : null}
          {item ? (
            <View style={row}>
              <Button
                id="admin-enabled"
                toggle
                label={t.active}
                selected={enabled}
                disabled={busy}
                press={() => setEnabled(true)}
              />
              <Button
                id="admin-disabled"
                toggle
                label={t.inactive}
                selected={!enabled}
                disabled={busy}
                press={() => setEnabled(false)}
              />
            </View>
          ) : null}
        </>
      ) : null}
      {credential ? (
        <>
          <Field
            id="admin-password"
            label={t.password}
            value={password}
            change={setPassword}
            max={128}
            editable={!busy}
            secure
          />
          <Field
            id="admin-password-repeat"
            label={t.repeat}
            value={repeat}
            change={setRepeat}
            max={128}
            editable={!busy}
            secure
          />
        </>
      ) : null}
      {problem ? <Feedback tone="bad">{t[problem]}</Feedback> : null}
      <Button
        id="admin-prepare"
        label={t.operation}
        icon="check"
        primary
        disabled={busy}
        press={() => proceed(false)}
      />
      <View style={row}>
        {item && !reset ? (
          <Button
            id="admin-reset"
            label={t.reset}
            icon="lock"
            press={() => {
              setReset(true);
              setProblem(undefined);
            }}
            disabled={busy}
          />
        ) : null}
        <Button
          id="admin-edit-close"
          label={t.cancel}
          disabled={busy}
          press={
            reset
              ? () => {
                  setReset(false);
                  setPassword('');
                  setRepeat('');
                  setProblem(undefined);
                }
              : close
          }
        />
      </View>
    </View>
  );
}
