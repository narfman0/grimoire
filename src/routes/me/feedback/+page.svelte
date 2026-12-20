<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { api } from '$lib/client/api';
  import { PLAYER_STATUS, STATUS_STYLE } from '$lib/feedback-status';
  import type { PageData } from './$types';
  export let data: PageData;

  /** The report whose "Still broken?" form is open. */
  let followingUp: number | null = null;
  let followUpText = '';
  let sending = false;
  let filed: { of: number; number: number } | null = null;

  function openFollowUp(number: number) {
    followingUp = number;
    followUpText = '';
    filed = null;
  }

  async function sendFollowUp(of: number, kind: string) {
    sending = true;
    try {
      const res = await api.post<{ number: number }>('/api/feedback', {
        kind: kind === 'idea' ? 'idea' : 'bug',
        message: followUpText.trim(),
        followUpOf: of
      });
      filed = { of, number: res.number };
      followingUp = null;
      followUpText = '';
      await invalidateAll();
    } catch {
      // api() already toasted
    } finally {
      sending = false;
    }
  }
</script>

<svelte:head><title>My feedback — Grimoire</title></svelte:head>

<section class="mx-auto max-w-2xl">
  <p class="mb-2 text-xs text-slate-400">
    <a class="hover:text-slate-200" href="/me/change-password">Password</a> ·
    <a class="hover:text-slate-200" href="/me/tokens">API tokens</a> ·
    <span class="text-slate-200">My feedback</span>
  </p>
  <h1 class="mb-1 text-2xl font-semibold">My feedback</h1>
  <p class="mb-4 text-sm text-slate-400">What you reported with the Feedback button, and where it is now.</p>

  {#if data.items.length === 0}
    <p class="text-sm text-slate-400">Nothing yet. Use <strong>Feedback</strong> at the top of any page.</p>
  {:else}
    <ul class="space-y-3">
      {#each data.items as f (f.number)}
        <li id={`fb-${f.number}`} class="scroll-mt-4 rounded-lg border border-slate-800 bg-slate-900/30 p-3 text-sm target:border-emerald-700">
          <div class="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span class="font-mono">#{f.number}</span>
            <span>{f.kind}</span>
            <span class="rounded border px-1 {STATUS_STYLE[f.status] ?? ''}">{PLAYER_STATUS[f.status] ?? f.status}</span>
            {#if f.followUpOf}<a class="hover:text-slate-200 hover:underline" href={`#fb-${f.followUpOf}`}>Follow-up to #{f.followUpOf}</a>{/if}
            {#if f.duplicateOf}<span>Same as #{f.duplicateOf}</span>{/if}
            <span class="ml-auto">{new Date(f.createdAt).toLocaleDateString()}</span>
          </div>
          <p class="line-clamp-3 whitespace-pre-wrap text-slate-300">{f.message}</p>
          {#if f.playerNote}
            <p class="mt-2 whitespace-pre-wrap border-l-2 border-emerald-800 pl-2 text-slate-200">{f.playerNote}</p>
          {/if}

          {#if f.status === 'fixed'}
            {#if filed?.of === f.number}
              <p class="mt-2 text-xs text-emerald-300" role="status">Sent as #{filed.number}. Thanks.</p>
            {:else if followingUp === f.number}
              <form class="mt-2 space-y-2" on:submit|preventDefault={() => sendFollowUp(f.number, f.kind)}>
                <label class="block text-xs text-slate-400" for={`followup-${f.number}`}>What still goes wrong?</label>
                <textarea
                  id={`followup-${f.number}`}
                  class="w-full rounded border border-slate-800 bg-slate-950 px-2 py-1 text-sm"
                  rows="3"
                  maxlength="4000"
                  bind:value={followUpText}
                ></textarea>
                <div class="flex gap-2">
                  <button
                    type="submit"
                    class="rounded border border-emerald-800 px-2 py-1 text-xs text-emerald-300 hover:bg-slate-800 disabled:opacity-40"
                    disabled={sending || followUpText.trim().length < 10}>Send</button
                  >
                  <button type="button" class="rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800" on:click={() => (followingUp = null)}
                    >Cancel</button
                  >
                </div>
              </form>
            {:else}
              <button class="mt-2 text-xs text-slate-400 hover:text-slate-200 hover:underline" on:click={() => openFollowUp(f.number)}
                >Still broken?</button
              >
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
