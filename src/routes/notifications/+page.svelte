<script lang="ts">
  import { onMount } from 'svelte';
  import { invalidate } from '$app/navigation';
  import { api } from '$lib/client/api';
  import type { PageData } from './$types';
  export let data: PageData;

  onMount(async () => {
    if (!data.notifications.some((n) => n.readAt === null)) return;
    try {
      await api.post('/api/notifications/mark-read', { ids: 'all' });
      // Only the layout (the header bell) depends on this; the list keeps
      // showing which ones were new.
      await invalidate('app:notifications');
    } catch {
      // api() already toasted
    }
  });

  const when = (ms: number) => new Date(ms).toLocaleString();
</script>

<svelte:head><title>Notifications — Grimoire</title></svelte:head>

<section class="mx-auto max-w-2xl">
  <h1 class="mb-4 text-2xl font-semibold">Notifications</h1>

  {#if data.notifications.length === 0}
    <p class="text-sm text-slate-400">Nothing yet.</p>
  {:else}
    <ul class="space-y-2">
      {#each data.notifications as n (n.id)}
        <li
          class="rounded-lg border p-3 text-sm {n.readAt === null
            ? 'border-emerald-900 bg-emerald-950/20'
            : 'border-slate-800 bg-slate-900/30'}"
        >
          <div class="mb-1 flex items-center gap-2 text-xs text-slate-400">
            {#if n.readAt === null}<span class="font-semibold text-emerald-300">New</span>{/if}
            <span>{n.type === 'feedback_resolved' ? (n.feedbackNumber !== null ? `Your report #${n.feedbackNumber}` : 'Feedback') : n.type === 'homebrew_version_published' ? 'Homebrew update' : n.type}</span>
            <span class="ml-auto">{when(n.createdAt)}</span>
          </div>
          {#if n.type === 'feedback_resolved' && n.feedbackNumber !== null}
            <a class="block text-slate-200 hover:text-emerald-300" href={`/me/feedback#fb-${n.feedbackNumber}`}>
              <span class="whitespace-pre-wrap">{n.body ?? `Your report #${n.feedbackNumber} was updated.`}</span>
            </a>
          {:else if n.type === 'homebrew_version_published' && n.contentKind && n.contentSlug}
            {@const label = `${n.contentKind} ${n.contentSlug}: version ${n.fromVersion ?? 'latest'} → ${n.toVersion ?? '?'}`}
            {#if n.authorUsername}
              <a
                class="text-slate-200 hover:text-emerald-300"
                href={`/content/browse/${encodeURIComponent(n.authorUsername)}/${encodeURIComponent(n.contentKind)}/${encodeURIComponent(n.contentSlug)}`}
                >{label}</a
              >
              <span class="text-xs text-slate-500">by {n.authorUsername}</span>
            {:else}
              <span class="text-slate-200">{label}</span>
            {/if}
          {:else}
            <p class="whitespace-pre-wrap text-slate-200">{n.body ?? n.type}</p>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
