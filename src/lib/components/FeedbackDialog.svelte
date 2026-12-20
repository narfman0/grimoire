<!--
  In-app feedback: a player describes a bug or an idea, and the server files
  it as a GitHub issue (POST /api/feedback, docs/feedback-flow.md). Only the
  route id is sent with it (`/c/[code]`), never the address: the issue is
  public, and addresses carry campaign codes and watch tokens.
-->
<script lang="ts">
  import { createEventDispatcher, onMount, tick } from 'svelte';
  import { api } from '$lib/client/api';

  /** Route id of the page the dialog was opened from (`$page.route.id`). */
  export let page: string | undefined;

  const dispatch = createEventDispatcher<{ close: null }>();

  let kind: 'bug' | 'idea' | 'other' = 'bug';
  let message = '';
  let busy = false;
  let filed: { issue: number; url: string } | null = null;
  let textarea: HTMLTextAreaElement;

  $: tooShort = message.trim().length < 10;

  onMount(() => {
    void tick().then(() => textarea?.focus());
  });

  async function send() {
    if (busy || tooShort) return;
    busy = true;
    try {
      filed = await api.post<{ issue: number; url: string }>('/api/feedback', {
        kind,
        message: message.trim(),
        page,
        userAgent: navigator.userAgent.slice(0, 400)
      });
    } catch {
      // api() already toasted
    } finally {
      busy = false;
    }
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') dispatch('close');
  }
</script>

<svelte:window on:keydown={onKey} />

<div
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
  role="presentation"
  on:click|self={() => dispatch('close')}
>
  <div
    class="w-full max-w-md rounded-lg border border-slate-700 bg-slate-900 p-4 text-sm text-slate-200 shadow-xl"
    role="dialog"
    aria-modal="true"
    aria-labelledby="feedback-title"
  >
    <h2 id="feedback-title" class="mb-3 text-base font-semibold">Send feedback</h2>
    {#if filed}
      <p class="mb-4">
        Thanks! It is filed as
        <a class="text-emerald-300 underline" href={filed.url} target="_blank" rel="noopener">#{filed.issue}</a>.
        You can follow it there.
      </p>
      <div class="flex justify-end">
        <button class="rounded bg-slate-700 px-3 py-1 hover:bg-slate-600" on:click={() => dispatch('close')}>Close</button>
      </div>
    {:else}
      <form on:submit|preventDefault={send} class="flex flex-col gap-3">
        <fieldset class="flex gap-4" aria-label="Kind of feedback">
          {#each [['bug', 'Something is broken'], ['idea', 'Idea'], ['other', 'Other']] as [value, label]}
            <label class="flex items-center gap-1">
              <input type="radio" name="feedback-kind" {value} bind:group={kind} />
              {label}
            </label>
          {/each}
        </fieldset>
        <label class="flex flex-col gap-1">
          <span class="text-xs text-slate-400">
            {kind === 'bug'
              ? 'What happened, and what did you expect? Which character or encounter?'
              : 'What would you like?'}
          </span>
          <textarea
            bind:this={textarea}
            bind:value={message}
            rows="6"
            maxlength="4000"
            class="rounded border border-slate-700 bg-slate-950 p-2 text-sm"
          ></textarea>
        </label>
        <p class="text-xs text-slate-500">
          This becomes a public GitHub issue. Your name, email and this page's address are not included, so leave
          invite and watch links out of the text too.
        </p>
        <div class="flex justify-end gap-2">
          <button type="button" class="rounded px-3 py-1 hover:bg-slate-800" on:click={() => dispatch('close')}>Cancel</button>
          <button
            type="submit"
            class="rounded bg-emerald-700 px-3 py-1 text-white hover:bg-emerald-600 disabled:opacity-40"
            disabled={busy || tooShort}
          >
            {busy ? 'Sending…' : 'Send'}
          </button>
        </div>
      </form>
    {/if}
  </div>
</div>
