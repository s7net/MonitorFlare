import { useEffect, useState } from 'react';
import { Button, Input, Loader } from '@cloudflare/kumo';
import { ArrowDownIcon, ArrowUpIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import type { Service } from '../types';
import type { SettingsProps } from './AdminApp';
import { ConfirmButton, PageHeader, Section, useToast } from './ui';

export function GroupsSection({ settings, reload }: SettingsProps) {
  const toast = useToast();
  const [services, setServices] = useState<Service[]>();
  const [editing, setEditing] = useState<string>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api<Service[]>('/api/services?summary=1').then(setServices).catch(() => setFailed(true));
  }, []);

  const counts = new Map((settings.serviceGroups ?? []).map(group => [group, 0]));
  for (const { groupName } of services ?? []) {
    if (groupName) counts.set(groupName, (counts.get(groupName) ?? 0) + 1);
  }

  async function move(index: number, offset: -1 | 1) {
    const order = [...counts.keys()];
    const target = index + offset;
    if (busy || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    setBusy(true);
    try {
      await api('/api/admin/groups', { method: 'PUT', json: { order } });
      await reload();
    } catch (err) {
      toast.error('Could not reorder groups', errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function start(group?: string) {
    setEditing(group);
    setName(group ?? '');
  }

  async function change(previous: string | undefined, next: string | null) {
    setBusy(true);
    try {
      await api('/api/admin/groups', { method: 'PUT', json: { previous, name: next } });
      await reload();
      if (previous) setServices(list => list?.map(s => s.groupName === previous ? { ...s, groupName: next } : s));
      start();
      toast.success(!next ? 'Group removed' : previous ? 'Group renamed' : 'Group created');
    } catch (err) {
      toast.error('Could not save group', errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <PageHeader title="Groups" description="Create groups here, then select one when adding or editing a service." />
    <div className="grid gap-8">
      <form onSubmit={e => { e.preventDefault(); void change(editing, name.trim()); }}>
        <Section title={editing ? 'Rename group' : 'New group'} footer={<>
          {editing && <Button type="button" disabled={busy} onClick={() => start()}>Cancel</Button>}
          <Button type="submit" variant="primary" loading={busy} disabled={!name.trim() || name.trim() === editing}>
            {editing ? 'Save name' : 'Create group'}
          </Button>
        </>}>
          <Input required label="Group name" maxLength={80} placeholder="Core APIs" value={name}
            onChange={e => setName(e.target.value)} />
        </Section>
      </form>
      <Section title="Service groups" description="Use the arrows to change the display order. Changes save automatically. Empty groups stay hidden on the status page.">
        {failed ? <p role="alert">Could not load service counts. Reload the page.</p> : !services ? <Loader /> :
          !counts.size ? <p>No groups yet.</p> :
          [...counts].map(([group, count], index) => (
            <div key={group} className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="break-all font-medium">{group}</div>
                <span className="text-sm text-kumo-subtle">{count} {count === 1 ? 'service' : 'services'}</span>
              </div>
              <div className="flex gap-2">
                <Button size="sm" shape="square" icon={<ArrowUpIcon />} aria-label={`Move ${group} up`}
                  disabled={busy || index === 0} onClick={() => move(index, -1)} />
                <Button size="sm" shape="square" icon={<ArrowDownIcon />} aria-label={`Move ${group} down`}
                  disabled={busy || index === counts.size - 1} onClick={() => move(index, 1)} />
                <Button size="sm" disabled={busy} onClick={() => start(group)}>Rename</Button>
                <ConfirmButton disabled={busy} title={`Delete ${group}?`} confirmLabel="Delete group"
                  description="Services will move to the ungrouped list. Monitoring and history will be kept."
                  onConfirm={() => change(group, null)}>Delete</ConfirmButton>
              </div>
            </div>
          ))}
      </Section>
    </div>
  </>;
}
