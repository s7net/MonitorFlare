import { useEffect, useState } from 'react';
import { Button, Input, Loader, Select } from '@cloudflare/kumo';
import { ArrowDownIcon, ArrowUpIcon } from '@phosphor-icons/react';
import { groupTree } from '../../../src/shared/groups';
import { api, errorMessage } from '../api';
import type { Service } from '../types';
import type { SettingsProps } from './AdminApp';
import { ConfirmButton, PageHeader, Section, useToast } from './ui';
import { t, tItems, confirmDelete, isFa } from '../i18n';
import { num } from '../format';

export function GroupsSection({ settings, reload }: SettingsProps) {
  const toast = useToast();
  const [services, setServices] = useState<Service[]>();
  const [editing, setEditing] = useState<string>();
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api<Service[]>('/api/services').then(setServices).catch(() => setFailed(true));
  }, []);

  const counts = new Map((settings.serviceGroups ?? []).map(group => [group, 0]));
  for (const { groupName } of services ?? []) {
    if (groupName) counts.set(groupName, (counts.get(groupName) ?? 0) + 1);
  }

  const tree = groupTree(counts.keys(), settings.groupParents);
  const owner = (group: string) => tree.paths.get(group)?.at(-2) ?? '';
  const siblings = (group: string) => tree.children.get(owner(group)) ?? [];
  const parents = tree.order.filter(g => !editing || !tree.paths.get(g)?.includes(editing));

  async function move(group: string, offset: -1 | 1) {
    const order = [...counts.keys()];
    const index = order.indexOf(group);
    const peers = siblings(group);
    const target = order.indexOf(peers[peers.indexOf(group) + offset]);
    if (busy || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    setBusy(true);
    try {
      await api('/api/admin/groups', { method: 'PUT', json: { order } });
      await reload();
    } catch (err) {
      toast.error(t('Could not reorder groups'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function start(group?: string) {
    setEditing(group);
    setParent(group ? owner(group) : '');
    setName(group ?? '');
  }

  async function change(previous: string | undefined, next: string | null) {
    setBusy(true);
    try {
      await api('/api/admin/groups', { method: 'PUT', json: { previous, name: next, parent: next ? parent : undefined } });
      await reload();
      if (previous) setServices(list => list?.map(s => s.groupName === previous ? { ...s, groupName: next } : s));
      start();
      toast.success(!next ? t('Group removed') : previous ? t('Group updated') : t('Group created'));
    } catch (err) {
      toast.error(t('Could not save group'), errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <PageHeader title={t('Groups')} description={t('Create groups here, then select one when adding or editing a service.')} />
    <div className="grid gap-8">
      <form onSubmit={e => { e.preventDefault(); void change(editing, name.trim()); }}>
        <Section title={editing ? t('Edit group') : t('New group')} footer={<>
          {editing && <Button type="button" disabled={busy} onClick={() => start()}>{t('Cancel')}</Button>}
          <Button type="submit" variant="primary" loading={busy} disabled={!name.trim() || (name.trim() === editing && parent === owner(editing))}>
            {editing ? t('Save group') : t('Create group')}
          </Button>
        </>}>
          <div className="grid max-w-2xl items-start gap-3 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
          <Select label={t('Parent group')} value={parent ? 'group:' + parent : 'none'}
            items={tItems({ none: t('Top level'), ...Object.fromEntries(parents.map(g => ['group:' + g, tree.paths.get(g)!.join(' / ')])) })}
            onValueChange={v => setParent(v?.startsWith('group:') ? v.slice(6) : '')} />
          <Input required label={t('Group name')} maxLength={80} placeholder={t('Core APIs')} value={name}
            onChange={e => setName(e.target.value)} />
          </div>
        </Section>
      </form>
      <Section title={t('Service groups')} description={t('Use the arrows to change the display order. Changes save automatically. Empty groups stay hidden on the status page.')}>
        {failed ? <p role="alert">{t('Could not load service counts. Reload the page.')}</p> : !services ? <Loader /> :
          !counts.size ? <p>{t('No groups yet.')}</p> :
          tree.order.map(group => {
            const count = counts.get(group) ?? 0;
            const peers = siblings(group);
            const index = peers.indexOf(group);
            return (
            <div key={group} style={{ paddingInlineStart: Math.min(5, tree.paths.get(group)!.length - 1) * 16 }} className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="break-all font-medium">{owner(group) && <span className="text-kumo-subtle">↳ </span>}{group}</div>
                <span className="text-sm text-kumo-subtle">{isFa ? `${num(count)} سرویس` : `${count} ${count === 1 ? 'service' : 'services'}`}</span>
              </div>
              <div className="flex gap-2">
                <Button size="sm" shape="square" icon={<ArrowUpIcon />} aria-label={`Move ${group} up`}
                  disabled={busy || index === 0} onClick={() => move(group, -1)} />
                <Button size="sm" shape="square" icon={<ArrowDownIcon />} aria-label={`Move ${group} down`}
                  disabled={busy || index === peers.length - 1} onClick={() => move(group, 1)} />
                <Button size="sm" disabled={busy} onClick={() => start(group)}>{t('Edit')}</Button>
                <ConfirmButton disabled={busy} title={confirmDelete(group)} confirmLabel={t('Delete group')}
                  description={t('Direct services will become ungrouped. Subgroups move up one level. Monitoring and history are kept.')}
                  onConfirm={() => change(group, null)}>{t('Delete')}</ConfirmButton>
              </div>
            </div>
          );})}
      </Section>
    </div>
  </>;
}
