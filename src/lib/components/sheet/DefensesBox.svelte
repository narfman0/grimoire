<script lang="ts">
  import { titleCase } from './sheet-model';

  export let resistances: string[] = [];
  export let immunities: string[] = [];
  export let vulnerabilities: string[] = [];
  /** Conditions the character is immune to, when the engine reports any. */
  export let conditionImmunities: string[] = [];

  $: rows = [
    { label: 'Resistances', items: resistances },
    { label: 'Immunities', items: immunities },
    { label: 'Vulnerabilities', items: vulnerabilities },
    { label: 'Condition Immunities', items: conditionImmunities }
  ].filter((r) => (r.items ?? []).length > 0);
</script>

<section class="rounded-lg border border-slate-800 bg-slate-900/30 p-4" aria-label="Defenses">
  <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Defenses</h2>
  {#if rows.length === 0}
    <p class="text-xs text-slate-500">None</p>
  {:else}
    <dl class="space-y-1 text-sm">
      {#each rows as r}
        <div>
          <dt class="inline text-slate-400">{r.label}:</dt>
          <dd class="inline text-slate-200">{r.items.map(titleCase).join(', ')}</dd>
        </div>
      {/each}
    </dl>
  {/if}
</section>
