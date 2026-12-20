<script lang="ts">
  // The live party view. Everyone at the table can tap anyone's HP, slots,
  // conditions… (when the campaign allows it). Taps are vitals ops: they
  // render instantly through the optimistic queue, travel to the server as
  // ops that apply against whatever is stored when they commit (so
  // concurrent taps never stomp each other), and come back to every other
  // screen over SSE within a moment.
  import { onDestroy, onMount } from 'svelte';
  import PartyDashboard from '$lib/components/dashboard/PartyDashboard.svelte';
  import TablePermissionsPanel from '$lib/components/campaign/TablePermissionsPanel.svelte';
  import { tableAccess } from '$lib/dashboard/access';
  import { api } from '$lib/client/api';
  import { toasts, type ApiError } from '$lib/client/errors';
  import { confirmDialog } from '$lib/components/ui/confirm';
  import { createVitalsQueue, type VitalsAck } from '$lib/client/vitals-queue';
  import { memberWithVitals } from '$lib/dashboard/vitals';
  import { activityFromLog, type ActivityEntry } from '$lib/dashboard/activity';
  import {
    connectDashboard,
    type ConnectedDashboard,
    type DashboardStatus
  } from '$lib/realtime/dashboard-channel';
  import type { VitalsOp } from '$lib/rules/vitals-ops';
  import type { AdjustEvent, LiveVitalsEvent, PartyDashboard as Dashboard } from '$lib/dashboard/types';
  import type { PageData } from './$types';

  export let data: PageData;

  const base = `/api/campaigns/${data.campaign.code}`;
  const ACTIVITY_LIMIT = 20;
  const UNDO_MS = 10_000;

  let conn: ConnectedDashboard | null = null;
  let dashboard: Dashboard = data.dashboard;
  let status: DashboardStatus = 'connecting';
  let live = false;
  let busy = false;

  // Silent: the CAS 409 gets a dialog, not a toast; other failures toast below.
  const queue = createVitalsQueue((id, body) =>
    api.post<VitalsAck>(`${base}/characters/${id}/vitals`, body, { silent: true })
  );
  const { view, busy: pendingStore } = queue;

  // Every server snapshot (SSR, poll, SSE) feeds the queue; it keeps the
  // newest and re-applies anything still pending on top.
  $: for (const m of dashboard.party) {
    if (m.vitals && m.limits) {
      queue.adopt(m.id, { vitals: m.vitals, limits: m.limits, updatedAt: m.updatedAt, recentOpIds: m.recentOpIds });
    }
  }
  $: shown = {
    ...dashboard,
    party: dashboard.party.map((m) => ($view[m.id] ? memberWithVitals(m, $view[m.id]) : m))
  };
  // Controls follow the campaign's table permissions as the dashboard
  // reports them, so a DM's change reaches every open table view on its
  // next poll without a reload.
  $: access = tableAccess(
    dashboard.party.map((m) => m.id),
    { isDm: data.role === 'dm', ownIds: data.ownIds },
    dashboard.permissions ?? { editOthersVitals: true, planForOthers: true }
  );
  let settingsOpen = false;

  $: nameOf = (id: string) => dashboard.party.find((m) => m.id === id)?.name ?? 'Someone';

  // ---- activity feed + change flashes ----------------------------------
  // Combat/vitals changes only — no "gained Longbow" build edits.
  let activity: ActivityEntry[] = activityFromLog(data.dashboard.log, ACTIVITY_LIMIT);
  let flashes: Record<string, { id: number; text: string }> = {};
  let flashSeq = 0;

  function onLive(e: LiveVitalsEvent) {
    queue.adopt(e.characterId, e);
    if (!e.summary) return;
    const who = e.actor?.username ?? 'someone';
    activity = [
      { id: `${e.opId ?? e.updatedAt}-${e.characterId}`, at: Date.now(), text: `${nameOf(e.characterId)}: ${e.summary} · ${who}` },
      ...activity.filter((a) => a.id !== `${e.opId ?? e.updatedAt}-${e.characterId}`)
    ].slice(0, ACTIVITY_LIMIT);
    if (!queue.isOwnOp(e.opId)) {
      flashes = { ...flashes, [e.characterId]: { id: ++flashSeq, text: `${e.summary} · ${who}` } };
    }
  }

  // ---- undo -------------------------------------------------------------
  let undo: { characterId: string; text: string; ops: VitalsOp[] } | null = null;
  let undoTimer: ReturnType<typeof setTimeout> | null = null;

  function offerUndo(characterId: string, ack: VitalsAck) {
    if (ack.undo.length === 0) return;
    if (undoTimer) clearTimeout(undoTimer);
    undo = { characterId, text: `${nameOf(characterId)}: ${ack.summary}`, ops: ack.undo };
    undoTimer = setTimeout(() => (undo = null), UNDO_MS);
  }

  async function runUndo() {
    if (!undo) return;
    const { characterId, ops } = undo;
    undo = null;
    if (undoTimer) clearTimeout(undoTimer);
    await submit(characterId, ops, false);
  }

  // ---- writes -----------------------------------------------------------
  async function submit(characterId: string, ops: VitalsOp[], undoable = true): Promise<void> {
    try {
      const ack = await queue.submit(characterId, ops);
      if (undoable) offerUndo(characterId, ack);
    } catch (e) {
      const err = e as ApiError & { field?: 'currentHp' | 'tempHp'; actual?: number; lastChangedBy?: string | null };
      if (err.status === 409 && err.field && typeof err.actual === 'number') {
        const target = ops.find(
          (o) => (o.op === 'setHp' && err.field === 'currentHp') || (o.op === 'setTempHp' && err.field === 'tempHp')
        ) as { value: number } | undefined;
        const label = err.field === 'currentHp' ? 'HP' : 'temp HP';
        const yes = await confirmDialog({
          title: `${label} changed`,
          message: `${err.lastChangedBy ?? 'Someone'} changed ${nameOf(characterId)}'s ${label} to ${err.actual}. Set it to ${target?.value ?? '?'} anyway?`,
          confirmLabel: `Set to ${target?.value ?? '?'}`,
          cancelLabel: `Keep ${err.actual}`
        });
        if (yes) {
          const fresh = ops.map((o) =>
            (o.op === 'setHp' && err.field === 'currentHp') || (o.op === 'setTempHp' && err.field === 'tempHp')
              ? { ...o, expected: err.actual as number }
              : o
          );
          await submit(characterId, fresh, undoable);
        }
        return;
      }
      toasts.add({ type: 'error', message: err.message ?? 'Change not saved', requestId: err.requestId });
    }
  }

  function onOps(e: CustomEvent<{ characterId: string; ops: VitalsOp[] }>) {
    void submit(e.detail.characterId, e.detail.ops);
  }

  // Encounter strip quick HP (DM): monsters and PC participant rows.
  async function adjust(e: CustomEvent<AdjustEvent>) {
    const { target, mode, amount } = e.detail;
    if (target.kind === 'character') {
      await submit(target.id, [{ op: mode, amount }]);
      return;
    }
    busy = true;
    try {
      await api.post(`/api/encounters/${target.encounterId}/participants/${target.id}/hp`, mode === 'damage' ? { damage: amount } : { heal: amount });
      await conn?.refresh();
    } catch {
      // api() already toasted; the next poll shows server truth
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    conn = connectDashboard({
      url: `${base}/dashboard`,
      liveUrl: `${base}/live`,
      seed: data.dashboard,
      onLive
    });
    const a = conn.data.subscribe((v) => (dashboard = v));
    const b = conn.status.subscribe((s) => (status = s));
    const c = conn.live.subscribe((l) => (live = l));
    return () => {
      a();
      b();
      c();
    };
  });
  onDestroy(() => {
    conn?.destroy();
    if (undoTimer) clearTimeout(undoTimer);
  });
</script>

<svelte:head>
  <title>{dashboard.campaign.name} — table view</title>
</svelte:head>

<div class="mb-3 flex items-center justify-between gap-2 text-xs text-slate-500">
  <a class="hover:text-slate-300" href={`/c/${data.campaign.code}`}>← Campaign</a>
  <span data-testid="live-indicator">{live ? '● live' : '○ polling'}</span>
  {#if data.role === 'dm'}
    <span class="hidden sm:inline">Shown to the table: player view only — hidden creatures stay hidden.</span>
    <button
      type="button"
      class="rounded border border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
      aria-expanded={settingsOpen}
      aria-controls="table-settings"
      on:click={() => (settingsOpen = !settingsOpen)}>⚙ Settings</button
    >
  {/if}
</div>
{#if data.role === 'dm' && settingsOpen}
  <section id="table-settings" class="mb-4 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
    <TablePermissionsPanel
      code={data.campaign.code}
      permissions={dashboard.permissions}
      on:changed={(e) => {
        dashboard = { ...dashboard, permissions: e.detail };
        void conn?.refresh();
      }}
    />
  </section>
{/if}

<PartyDashboard
  data={shown}
  {status}
  editable={data.role === 'dm'}
  {busy}
  {access}
  pendingIds={$pendingStore}
  {flashes}
  {activity}
  on:adjust={adjust}
  on:ops={onOps}
/>

{#if undo}
  <div
    class="fixed inset-x-0 bottom-4 z-40 mx-auto flex w-fit max-w-[95vw] items-center gap-3 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm text-slate-100 shadow-lg"
    role="status"
    data-testid="undo-toast"
  >
    <span class="truncate">{undo.text}</span>
    <button
      type="button"
      class="rounded bg-sky-700 px-3 py-1 font-semibold hover:bg-sky-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      on:click={runUndo}>Undo</button
    >
    <button
      type="button"
      class="text-slate-400 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      aria-label="Dismiss"
      on:click={() => (undo = null)}>×</button
    >
  </div>
{/if}
