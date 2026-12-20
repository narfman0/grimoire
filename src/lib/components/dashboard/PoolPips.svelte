<script lang="ts">
  // One spendable pool as tappable pips: a filled pip spends one, an empty
  // pip restores one. Large pools (> 10) render as a counter with −/+.
  // Read-only when `editable` is false.
  import { createEventDispatcher } from 'svelte';

  export let label: string;
  export let max: number;
  export let used: number;
  export let editable = false;
  /** Tailwind text colour for available pips. */
  export let tone = 'text-sky-300';

  const dispatch = createEventDispatcher<{ spend: void; restore: void }>();
  $: left = Math.max(0, max - used);
</script>

<div class="flex items-center gap-1.5 text-xs" data-testid="pool" data-pool={label}>
  <span class="min-w-0 truncate text-slate-400" title={label}>{label}</span>
  {#if max > 10}
    {#if editable}
      <button
        type="button"
        class="h-7 w-7 rounded border border-slate-700 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-30"
        aria-label="Spend one {label}"
        disabled={left === 0}
        on:click={() => dispatch('spend')}>−</button
      >
    {/if}
    <span class="font-mono text-slate-100">{left}/{max}</span>
    {#if editable}
      <button
        type="button"
        class="h-7 w-7 rounded border border-slate-700 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-30"
        aria-label="Restore one {label}"
        disabled={used === 0}
        on:click={() => dispatch('restore')}>+</button
      >
    {/if}
  {:else}
    <span class="flex flex-wrap gap-0.5" aria-label="{label}: {left} of {max} left">
      {#each Array(max) as _, i}
        {@const available = i < left}
        {#if editable}
          <button
            type="button"
            class="flex h-7 w-6 items-center justify-center rounded text-base leading-none hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 {available
              ? tone
              : 'text-slate-600'}"
            aria-label={available ? `Spend ${label} (${left} of ${max} left)` : `Restore ${label} (${left} of ${max} left)`}
            on:click={() => dispatch(available ? 'spend' : 'restore')}>{available ? '●' : '○'}</button
          >
        {:else}
          <span class="text-sm leading-none {available ? tone : 'text-slate-600'}">{available ? '●' : '○'}</span>
        {/if}
      {/each}
    </span>
  {/if}
</div>
