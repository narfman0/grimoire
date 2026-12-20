<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { api } from '$lib/client/api';
  import { STATUS_STYLE } from '$lib/feedback-status';
  import type { PageData } from './$types';
  export let data: PageData;

  const OPEN = ['new', 'queued', 'working', 'needs-owner'];
  const FILTERS = [
    ['open', 'Open'],
    ['ready', 'Ready'],
    ['all', 'All']
  ] as const;
  type Filter = (typeof FILTERS)[number][0];
  let show: Filter = 'open';
  let busy = 0;
  let notes: Record<number, string> = {};
  /** Message to the reporter, sent with the next status change. */
  let playerNotes: Record<number, string> = {};

  $: items =
    show === 'open'
      ? data.items.filter((f) => OPEN.includes(f.status))
      : show === 'ready'
        ? data.items.filter((f) => f.status === 'ready')
        : data.items;
  $: waiting = data.items.filter((f) => f.status === 'needs-owner').length;
  $: ready = data.items.filter((f) => f.status === 'ready').length;

  async function move(number: number, status: string) {
    busy = number;
    try {
      const note = notes[number]?.trim();
      const playerNote = playerNotes[number]?.trim();
      await api.patch(`/api/feedback/${number}`, {
        status,
        ...(note ? { note } : {}),
        ...(playerNote ? { playerNote } : {})
      });
      notes[number] = '';
      playerNotes[number] = '';
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      busy = 0;
    }
  }

  const when = (ms: number) => new Date(ms).toLocaleString();
</script>

<svelte:head><title>Feedback · Admin · Grimoire</title></svelte:head>

<header class="mb-6 flex items-end justify-between gap-4">
  <div>
    <h1 class="text-2xl font-semibold">Feedback</h1>
    <p class="text-sm text-slate-400">
      Reports from the Feedback button. The agent worker triages and fixes <code>new</code> and <code>queued</code>
      ones, and releases approved fixes in batches. {waiting} waiting on you, {ready} <code>ready</code> (fixed, waiting for the release).
    </p>
  </div>
  <div class="flex gap-1 text-xs">
    {#each FILTERS as [v, label]}
      <button
        class="rounded border px-2 py-1 {show === v ? 'border-slate-500 text-slate-100' : 'border-slate-800 text-slate-400'}"
        on:click={() => (show = v)}>{label}</button
      >
    {/each}
  </div>
</header>

{#if items.length === 0}
  <p class="rounded border border-slate-800 bg-slate-900/40 p-6 text-sm text-slate-400">Nothing here.</p>
{:else}
  <ul class="space-y-4">
    {#each items as f (f.number)}
      <li class="rounded-lg border border-slate-800 bg-slate-900/30 p-4 text-sm" id={`f${f.number}`}>
        <div class="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span class="font-mono text-slate-200">#{f.number}</span>
          <span>{f.kind}</span>
          <span class="rounded border px-1 {STATUS_STYLE[f.status] ?? ''}">{f.status}</span>
          <span>by {f.reporter ?? 'deleted user'}</span>
          {#if f.page}<code>{f.page}</code>{/if}
          {#if f.attempts}<span>{f.attempts} attempt{f.attempts === 1 ? '' : 's'}</span>{/if}
          {#if f.fixCommit}<a class="text-emerald-300 hover:underline" href={`https://github.com/narfman0/grimoire/commit/${f.fixCommit}`}>fix {f.fixCommit.slice(0, 7)}</a>{/if}
          {#if f.branch}<a class="text-amber-300 hover:underline" href={`https://github.com/narfman0/grimoire/compare/master...${f.branch}`}>{f.branch}</a>{/if}
          {#if f.duplicateOf}<a class="hover:underline" href={`#f${f.duplicateOf}`}>duplicate of #{f.duplicateOf}</a>{/if}
          {#if f.followUpOf}<a class="text-amber-300 hover:underline" href={`#f${f.followUpOf}`}>follow-up to #{f.followUpOf}</a>{/if}
          <span class="ml-auto">{when(f.createdAt)}</span>
        </div>
        <p class="mb-3 whitespace-pre-wrap rounded border border-slate-800 bg-slate-950 px-3 py-2 text-slate-300">{f.message}</p>
        {#if f.playerNote}
          <p class="mb-3 whitespace-pre-wrap border-l-2 border-emerald-800 pl-2 text-xs text-slate-300">
            <span class="text-slate-500">To the reporter:</span>
            {f.playerNote}
          </p>
        {/if}

        {#if f.events?.length}
          <details class="mb-3" open={f.status === 'needs-owner'}>
            <summary class="cursor-pointer text-xs text-slate-400">History ({f.events.length})</summary>
            <ol class="mt-2 space-y-2 border-l border-slate-800 pl-3">
              {#each f.events as e}
                <li>
                  <p class="text-xs text-slate-500">{when(e.createdAt)} · {e.actor} → <span class="text-slate-300">{e.status}</span></p>
                  {#if e.note}<pre class="mt-1 whitespace-pre-wrap font-sans text-xs text-slate-300">{e.note}</pre>{/if}
                </li>
              {/each}
            </ol>
          </details>
        {/if}

        <div class="flex flex-wrap items-center gap-2">
          <input
            class="min-w-48 flex-1 rounded border border-slate-800 bg-slate-950 px-2 py-1 text-xs"
            placeholder="note (optional; the fixer reads it)"
            bind:value={notes[f.number]}
          />
          <input
            class="min-w-48 flex-1 rounded border border-slate-800 bg-slate-950 px-2 py-1 text-xs"
            placeholder={f.playerNote ? 'new message to the reporter (replaces the one above)' : 'message to the reporter (optional; sent when idea/closed)'}
            aria-label="Message to the reporter"
            maxlength="2000"
            bind:value={playerNotes[f.number]}
          />
          {#each [['queued', 'Send to agent'], ['new', 'Triage again'], ['needs-owner', 'Mine'], ['idea', 'Idea'], ['closed', 'Close']] as [status, label]}
            {#if f.status !== status}
              <button
                class="rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800 disabled:opacity-40"
                disabled={busy === f.number}
                on:click={() => move(f.number, status)}>{label}</button
              >
            {/if}
          {/each}
        </div>
      </li>
    {/each}
  </ul>
{/if}
