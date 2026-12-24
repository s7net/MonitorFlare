import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Banner, Button, Empty, Input, LayerDialog, Loader, Select, Tooltip } from '@cloudflare/kumo';
import { DotsSixVerticalIcon, FolderPlusIcon, FoldersIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { groupTree } from '../../../src/shared/groups';
import { api, canEdit, errorMessage } from '../api';
import type { Service } from '../types';
import type { SettingsProps } from './AdminApp';
import { ConfirmButton, PageHeader, useGlide, useToast } from './ui';
import { DOT, groupState } from '../components/StatusTools';
import { t, tItems, confirmDelete, isFa } from '../i18n';

/** `group` is missing for a new one. */
interface Editing { group?: string; parent: string }

function GroupDialog({ editing, parents, onClose, onSave }: {
  editing: Editing; parents: { name: string; path: string }[]; onClose: () => void;
  onSave: (name: string, parent: string) => Promise<void>;
}) {
  const [name, setName] = useState(editing.group ?? '');
  const [parent, setParent] = useState(editing.parent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSave(name.trim(), parent);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <LayerDialog.Root open onOpenChange={(o) => !o && !busy && onClose()}>
      <LayerDialog.Content size="sm">
        <LayerDialog.Title>{editing.group ? t('Edit group') : t('New group')}</LayerDialog.Title>
        <LayerDialog.Body>
          <form id="group-form" onSubmit={submit} className="grid gap-4">
            {error && <Banner variant="error" size="sm" description={t(error)} />}
            <Input required autoFocus label={t('Group name')} maxLength={80} placeholder={t('Core APIs')} dir="auto" value={name}
              onChange={e => setName(e.target.value)} />
            <Select className="w-full" label={t('Parent group')} value={parent ? 'group:' + parent : 'none'}
              items={tItems({ none: t('Top level'), ...Object.fromEntries(parents.map(p => ['group:' + p.name, p.path])) })}
              onValueChange={v => setParent(v?.startsWith('group:') ? v.slice(6) : '')} />
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel={t('Cancel')}>
          <LayerDialog.Action type="submit" form="group-form" loading={busy}
            disabled={!name.trim() || (name.trim() === editing.group && parent === editing.parent)}>
            {editing.group ? t('Save group') : t('Create group')}
          </LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

export function GroupsSection({ settings, reload }: SettingsProps) {
  const toast = useToast();
  const [services, setServices] = useState<Service[]>();
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Editing>();
  const [busy, setBusy] = useState(false);
  /** The order on screen while a group is dragged and until it is saved. */
  const [order, setOrder] = useState<string[]>();
  const [drag, setDrag] = useState<string>();

  useEffect(() => {
    api<Service[]>('/api/services').then(setServices).catch(() => setFailed(true));
  }, []);

  const members = new Map((settings.serviceGroups ?? []).map(group => [group, [] as Service[]]));
  for (const s of services ?? []) {
    if (!s.groupName) continue;
    if (!members.has(s.groupName)) members.set(s.groupName, []);
    members.get(s.groupName)!.push(s);
  }
  const saved = [...members.keys()];
  const tree = groupTree(order ?? saved, settings.groupParents);
  const owner = (group: string) => tree.paths.get(group)?.at(-2) ?? '';
  const children = (group: string) => tree.children.get(group) ?? [];
  const everything = (group: string): Service[] => [...(members.get(group) ?? []), ...children(group).flatMap(everything)];

  const listRef = useRef<HTMLDivElement>(null);
  useGlide(listRef, [order, services, settings]);

  async function saveOrder(next?: string[]) {
    setDrag(undefined);
    if (!next || next.join('\n') === saved.join('\n')) return setOrder(undefined);
    setOrder(next);
    setBusy(true);
    try {
      await api('/api/admin/groups', { method: 'PUT', json: { order: next } });
      await reload();
    } catch (err) {
      toast.error(t('Could not reorder groups'), errorMessage(err));
    } finally {
      setOrder(undefined);
      setBusy(false);
    }
  }

  /** The order with `group` placed before or after a group that has the same parent. */
  function placed(group: string, peer: string, after: boolean) {
    const next = (order ?? saved).filter(g => g !== group);
    next.splice(next.indexOf(peer) + (after ? 1 : 0), 0, group);
    return next;
  }

  async function change(previous: string | undefined, name: string | null, parent?: string) {
    await api('/api/admin/groups', { method: 'PUT', json: { previous, name, parent } });
    if (previous) setServices(list => list?.map(s => s.groupName === previous ? { ...s, groupName: name } : s));
    await reload();
    toast.success(!name ? t('Group removed') : previous ? t('Group updated') : t('Group created'));
  }

  function row(group: string, depth = 0) {
    const own = members.get(group) ?? [];
    const peers = children(owner(group));
    const [label, tone] = groupState(everything(group));
    return (
      <div key={group} data-row={group} draggable={drag === group}
        className={`${depth ? 'border-t border-kumo-line' : 'overflow-hidden rounded-xl border border-kumo-line bg-kumo-base'} ${drag === group ? 'bg-kumo-fill opacity-50' : ''}`}
        onDragStart={e => { if (drag !== group) return; e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', group); }}
        onDragOver={e => {
          // Bubbles up to the ancestor that shares a parent with the dragged group.
          if (!drag || group === drag || owner(group) !== owner(drag)) return;
          const r = e.currentTarget.getBoundingClientRect();
          const next = placed(drag, group, e.clientY > r.top + r.height / 2);
          if (next.join('\n') !== (order ?? saved).join('\n')) setOrder(next);
        }}>
        <div className="mf-row grid grid-cols-1 items-center gap-x-6 gap-y-2 py-4 pe-3 ps-2 sm:ps-3 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="flex min-w-0 items-start gap-2.5" style={{ paddingInlineStart: Math.min(5, depth) * 24 }}>
            <button type="button" disabled={busy} title={t('Drag to reorder')} aria-label={`${t('Drag to reorder, or press the up and down arrow keys')}: ${group}`}
              className="grid size-7 shrink-0 cursor-grab place-items-center rounded-md text-kumo-subtle hover:bg-kumo-fill focus-visible:outline-2 focus-visible:outline-kumo-brand active:cursor-grabbing disabled:cursor-wait"
              onPointerDown={() => setDrag(group)}
              onPointerUp={() => setDrag(undefined)}
              onKeyDown={e => {
                const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
                const peer = peers[peers.indexOf(group) + step];
                if (!step) return;
                e.preventDefault();
                if (peer) void saveOrder(placed(group, peer, step > 0));
              }}>
              <DotsSixVerticalIcon size={20} weight="bold" />
            </button>
            <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 pt-0.5">
                <bdi className={`break-words font-medium ${depth ? 'text-[15px]' : 'text-lg'}`}>{group}</bdi>
                <bdi className={`text-[13px] ${tone || 'text-kumo-subtle'}`}>{everything(group).length ? label : t('Empty, hidden on the status page')}</bdi>
              </div>
              {own.length > 0 && (
                // As many equal columns as fit, so a long list stays aligned on every screen.
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(8.5rem,100%),1fr))] gap-x-4 gap-y-1.5 text-[13px] text-kumo-subtle">
                  {own.map(s => (
                    <li key={s.id} className="flex min-w-0 items-center gap-1.5">
                      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${(!s.paused && DOT[s.lastStatus ?? 'pending']) || DOT.pending}`} />
                      <bdi className="truncate" title={s.name}>{s.name}</bdi>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div className={`${canEdit('groups') ? 'flex' : 'hidden'} gap-0.5 ps-8 md:ps-0 [&_button:hover]:text-kumo-default [&_button]:text-kumo-subtle`}>
            <Tooltip content={t('Add subgroup')} render={<Button variant="ghost" shape="square" icon={<FolderPlusIcon size={20} />} disabled={busy}
              aria-label={`${t('Add subgroup')}: ${group}`} onClick={() => setEditing({ parent: group })} />} />
            <Tooltip content={t('Edit')} render={<Button variant="ghost" shape="square" icon={<PencilSimpleIcon size={20} />} disabled={busy}
              aria-label={`${t('Edit')} ${group}`} onClick={() => setEditing({ group, parent: owner(group) })} />} />
            <ConfirmButton variant="ghost" size="base" icon={<TrashIcon size={20} />} label={`${t('Delete')} ${group}`} disabled={busy}
              title={confirmDelete(group)} confirmLabel={t('Delete group')}
              description={t('Direct services will become ungrouped. Subgroups move up one level. Monitoring and history are kept.')}
              onConfirm={() => change(group, null).catch(err => toast.error(t('Could not save group'), errorMessage(err)))}>{t('Delete')}</ConfirmButton>
          </div>
        </div>
        {children(group).map(child => row(child, depth + 1))}
      </div>
    );
  }

  const add = <Button variant="primary" icon={<PlusIcon />} onClick={() => setEditing({ parent: '' })}>{t('New group')}</Button>;
  const ungrouped = services?.filter(s => !s.groupName).length ?? 0;

  return <>
    <PageHeader title={t('Groups')} description={t('The status page shows groups in this order. Drag to change it.')} action={add} />
    {failed ? <Banner variant="error" description={t('Could not load service counts. Reload the page.')} /> :
      !services ? <div className="flex justify-center py-20"><Loader /></div> :
      !saved.length ? <Empty icon={<FoldersIcon size={48} />} title={t('No groups yet.')}
        description={t('Create groups here, then select one when adding or editing a service.')} contents={add} /> : (
        // Names are usually English, so the list runs left to right in Persian too.
        <div ref={listRef} dir="ltr" className="grid min-w-0 grid-cols-1 gap-4"
          onDragOver={e => { if (drag) e.preventDefault(); }}
          onDrop={e => { e.preventDefault(); void saveOrder(order); }}
          onDragEnd={() => { if (drag) { setDrag(undefined); setOrder(undefined); } }}>
          {children('').map(group => row(group))}
        </div>
      )}
    {ungrouped > 0 && saved.length > 0 && (
      <p className="mt-6 text-sm text-kumo-subtle">
        {isFa ? `${ungrouped.toLocaleString('fa-IR')} سرویس هنوز گروه ندارد. ` : `${ungrouped} ${ungrouped === 1 ? 'service has' : 'services have'} no group yet. `}
        <a href="#services" className="text-kumo-default underline underline-offset-4">{t('Put them in a group from the services list')}</a>
      </p>
    )}
    {editing && (
      <GroupDialog editing={editing} onClose={() => setEditing(undefined)}
        parents={tree.order.filter(g => !editing.group || !tree.paths.get(g)!.includes(editing.group)).map(g => ({ name: g, path: tree.paths.get(g)!.join(' / ') }))}
        onSave={async (name, parent) => { await change(editing.group, name, parent); setEditing(undefined); }} />
    )}
  </>;
}
