<!--
  Party dashboard — the shared body of the spectator view (/watch/[token])
  and the table view (/c/[code]/table). One component, two wrappers: the
  wrappers own the data source; this owns the layout.

  Everything rendered here arrives already redacted to the player lens (see
  $lib/server/party-dashboard). This component never decides what a viewer
  may see; it only lays out what it was given. No pack description prose —
  names and numbers only.

  Layout: single column on a phone; party grid + side column (encounter
  strip, log) from `lg` up, which is the tablet-in-landscape table layout.

  Party members render as PartyMemberCard. `access` (table view) says which
  cards get controls; they dispatch `ops` (vitals ops) and the wrapper owns
  the request and the optimistic state. `editable` (DM only) adds quick
  damage/heal to the encounter strip and dispatches `adjust`. The spectator
  wrapper sets neither, so the spectator view has no controls at all.
-->
<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import HpBar from './HpBar.svelte';
  import QuickHpControl from './QuickHpControl.svelte';
  import PartyMemberCard from './PartyMemberCard.svelte';
  import HpBucketBadge from '$lib/components/HpBucketBadge.svelte';
  import type { HpBucket } from '$lib/realtime/reveals';
  import type { VitalsOp } from '$lib/rules/vitals-ops';
  import type { AdjustEvent, PartyDashboard } from '$lib/dashboard/types';
  import type { DashboardStatus } from '$lib/realtime/dashboard-channel';

  export let data: PartyDashboard;
  export let status: DashboardStatus = 'open';
  /** DM quick HP on the encounter strip (monsters and PC rows). */
  export let editable = false;
  /** Disables the strip controls while a request is in flight. */
  export let busy = false;
  /** Per party member: may this viewer write its vitals / economy? */
  export let access: Record<string, { vitals: boolean; economy: boolean }> = {};
  /** Party members with unconfirmed ops. */
  export let pendingIds: Set<string> = new Set();
  /** Change flashes per party member ("−7 · Ann"). */
  export let flashes: Record<string, { id: number; text: string }> = {};
  /** Live activity feed. When given, replaces the log list. */
  export let activity: Array<{ id: string; at: number; text: string }> | null = null;

  const dispatch = createEventDispatcher<{
    adjust: AdjustEvent;
    ops: { characterId: string; ops: VitalsOp[] };
  }>();

  $: enc = data.encounter;

  function time(ms: number): string {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  $: statusLabel =
    status === 'open'
      ? 'live'
      : status === 'gone'
        ? 'link no longer valid'
        : status === 'closed'
          ? 'closed'
          : 'reconnecting…';
</script>

<div class="mx-auto max-w-7xl">
  <header class="mb-4 flex flex-wrap items-baseline justify-between gap-2">
    <h1 class="text-xl font-semibold text-slate-100 lg:text-2xl">{data.campaign.name}</h1>
    <span
      class="rounded-full border px-2 py-0.5 text-xs {status === 'open'
        ? 'border-emerald-700 text-emerald-300'
        : status === 'gone'
          ? 'border-red-700 text-red-300'
          : 'border-slate-700 text-slate-400'}"
      data-testid="dashboard-status"
    >
      {statusLabel}
    </span>
  </header>

  <div class="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
    <!-- Party -->
    <section aria-label="Party" class="order-2 lg:order-1">
      {#if data.party.length === 0}
        <p class="text-sm text-slate-500">No characters in this campaign yet.</p>
      {/if}
      <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {#each data.party as m (m.id)}
          <PartyMemberCard
            member={m}
            canEditVitals={access[m.id]?.vitals ?? false}
            canEditEconomy={access[m.id]?.economy ?? false}
            pending={pendingIds.has(m.id)}
            flash={flashes[m.id] ?? null}
            on:ops={(e) => dispatch('ops', { characterId: m.id, ops: e.detail })}
          />
        {/each}
      </div>
    </section>

    <aside class="order-1 space-y-4 lg:order-2">
      <!-- Encounter strip -->
      {#if enc}
        <section aria-label="Encounter" class="rounded-lg border border-red-900/60 bg-slate-900/60 p-3">
          <div class="mb-2 flex items-baseline justify-between">
            <h2 class="font-semibold text-slate-100">{enc.name}</h2>
            <span class="text-xs text-slate-400">Round {enc.round}</span>
          </div>
          <ol class="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
            {#each enc.combatants as c (c.id)}
              <li
                class="{editable ? 'min-w-[16rem]' : 'min-w-[9rem]'} rounded border px-2 py-1.5 lg:min-w-0 {c.id === enc.activeParticipantId
                  ? 'border-amber-400 bg-amber-900/20'
                  : 'border-slate-800 bg-slate-950/40'}"
                aria-current={c.id === enc.activeParticipantId ? 'step' : undefined}
                data-testid="combatant"
              >
                <div class="flex items-baseline justify-between gap-2">
                  <span class="truncate text-sm {c.kind === 'pc' ? 'text-sky-200' : 'text-slate-100'}">
                    {#if c.id === enc.activeParticipantId}<span class="text-amber-300">▶ </span>{/if}{c.name}
                  </span>
                  <span class="font-mono text-xs text-slate-500" title="Initiative">{c.initiative ?? '—'}</span>
                </div>
                <div class="mt-1">
                  {#if c.maxHp != null}
                    <HpBar current={c.currentHp} max={c.maxHp} temp={c.tempHp} />
                  {:else}
                    <HpBucketBadge value={c.hpBucket as HpBucket} />
                  {/if}
                </div>
                {#if c.conditions.length > 0 || c.concentrating}
                  <div class="mt-1 flex flex-wrap gap-1">
                    {#if c.concentrating}
                      <span class="text-[10px] text-violet-300">◎ {c.concentrating}</span>
                    {/if}
                    {#each c.conditions as cond}
                      <span class="text-[10px] capitalize text-amber-300">{cond}</span>
                    {/each}
                  </div>
                {/if}
                {#if editable && enc}
                  {@const encounterId = enc.id}
                  <QuickHpControl
                    label={c.name}
                    {busy}
                    on:apply={(e) =>
                      dispatch('adjust', {
                        target: { kind: 'participant', id: c.id, encounterId },
                        ...e.detail
                      })}
                  />
                {/if}
              </li>
            {/each}
          </ol>
        </section>
      {/if}

      <!-- Recent log -->
      <section aria-label="Recent log" class="rounded-lg border border-slate-800 bg-slate-900/40 p-3">
        <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">
          {activity ? 'Activity' : 'Recent'}
        </h2>
        {#if activity}
          {#if activity.length === 0}
            <p class="text-xs text-slate-500">Nothing yet.</p>
          {:else}
            <ul class="max-h-[60vh] space-y-1.5 overflow-y-auto text-xs" aria-live="polite">
              {#each activity as a (a.id)}
                <li class="text-slate-300" data-testid="activity-entry">
                  <span class="font-mono text-slate-500">{time(a.at)}</span>
                  {a.text}
                </li>
              {/each}
            </ul>
          {/if}
        {:else if data.log.length === 0}
          <p class="text-xs text-slate-500">Nothing logged yet.</p>
        {:else}
          <ul class="max-h-[60vh] space-y-1.5 overflow-y-auto text-xs">
            {#each data.log as e (e.id)}
              <li class="text-slate-300" data-testid="log-entry">
                <span class="font-mono text-slate-500">{time(e.at)}</span>
                <span class={e.redacted ? 'italic text-slate-400' : ''}>{e.summary}</span>
                {#if e.source === 'combat' && e.hpBefore != null && e.hpAfter != null}
                  <span class="font-mono text-slate-400">HP {e.hpBefore}→{e.hpAfter}</span>
                {/if}
                {#if e.encounterName}
                  <span class="text-slate-600">· {e.encounterName}{e.round ? ` r${e.round}` : ''}</span>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </aside>
  </div>
</div>
