<!--
  Load state for a picker whose option list is fetched when it opens:
  a quiet "loading" line, or an error with a retry. Renders nothing once
  the list is in (or before anything was asked for). Phrasing content
  only, so it can sit inside a <label>.
-->
<script lang="ts">
  import type { PickerStatus } from '$lib/client/picker-options';

  export let status: PickerStatus;
  /** What is loading, for the message ("feats", "items"…). */
  export let label: string;
  export let onRetry: () => void;
</script>

{#if status === 'loading'}
  <span class="my-1 block text-[11px] text-slate-500" role="status" data-testid="picker-loading">
    Loading {label}…
  </span>
{:else if status === 'error'}
  <span
    class="my-1 flex items-center gap-2 text-[11px] text-amber-300"
    role="alert"
    data-testid="picker-error"
  >
    Couldn't load {label}.
    <button
      type="button"
      class="rounded border border-amber-700 px-1.5 py-0.5 text-amber-200 hover:bg-amber-900/40"
      on:click={onRetry}
    >
      Retry
    </button>
  </span>
{/if}
