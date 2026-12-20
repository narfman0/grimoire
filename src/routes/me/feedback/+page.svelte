<script lang="ts">
  import { PLAYER_STATUS, STATUS_STYLE } from '$lib/feedback-status';
  import type { PageData } from './$types';
  export let data: PageData;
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
        <li class="rounded-lg border border-slate-800 bg-slate-900/30 p-3 text-sm">
          <div class="mb-1 flex items-center gap-2 text-xs text-slate-400">
            <span class="font-mono">#{f.number}</span>
            <span>{f.kind}</span>
            <span class="rounded border px-1 {STATUS_STYLE[f.status] ?? ''}">{PLAYER_STATUS[f.status] ?? f.status}</span>
            <span class="ml-auto">{new Date(f.createdAt).toLocaleDateString()}</span>
          </div>
          <p class="line-clamp-3 whitespace-pre-wrap text-slate-300">{f.message}</p>
        </li>
      {/each}
    </ul>
  {/if}
</section>
