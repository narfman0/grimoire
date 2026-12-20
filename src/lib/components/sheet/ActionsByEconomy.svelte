<script lang="ts">
  import {
    ECONOMY_GROUPS,
    STANDARD_ACTIONS,
    type EconomyEntry,
    type EconomyGroup
  } from './sheet-model';

  export let groups: Record<EconomyGroup, EconomyEntry[]>;
  /** Action ids that carry a usable effect (grants / resource debit) —
   *  those entries get a Use button when `onUse` is wired. */
  export let usableActionIds: Set<string> = new Set();
  /** Action ids that can't be used right now (pool empty). */
  export let exhaustedActionIds: Set<string> = new Set();
  export let onUse: ((actionId: string) => void) | null = null;
  export let useDisabled = false;
</script>

<section class="rounded-lg border border-slate-800 bg-slate-900/30 p-4" aria-label="Actions">
  <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Actions</h2>
  {#each ECONOMY_GROUPS as g}
    {#if g.key === 'action' || groups[g.key].length > 0}
      <div class="mb-3 last:mb-0" data-testid="economy-{g.key}">
        <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-300/80">{g.label}</h3>
        {#if g.key === 'action'}
          <p class="mb-1 text-xs text-slate-400">
            <span class="text-slate-300">Standard Actions:</span>
            {STANDARD_ACTIONS.join(', ')}
          </p>
        {/if}
        <ul class="space-y-1 text-sm">
          {#each groups[g.key] as e (e.key)}
            <li class="flex flex-wrap items-baseline gap-x-2">
              <span class="font-medium text-slate-200">{e.name}</span>
              {#if e.uses}
                <span class="text-xs text-amber-200/90">• {e.uses}</span>
                {#if e.remaining != null}
                  <span class="text-[11px] text-slate-500">({e.remaining} left)</span>
                {/if}
              {/if}
              {#if e.cost}
                <span class="text-[11px] uppercase tracking-wide text-slate-500">{e.cost}</span>
              {/if}
              {#if e.summary}
                <span class="text-xs text-slate-400">{e.summary}</span>
              {/if}
              {#if onUse && e.actionId && usableActionIds.has(e.actionId)}
                <button
                  class="ml-auto rounded border border-emerald-700 bg-emerald-950/40 px-2 py-0 text-xs text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-40"
                  disabled={useDisabled || exhaustedActionIds.has(e.actionId)}
                  on:click={() => e.actionId && onUse?.(e.actionId)}
                >Use</button>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  {/each}
</section>
