<script lang="ts">
  import { titleCase, type PassiveScores } from './sheet-model';

  export let passives: PassiveScores;
  /** Derived senses in feet (darkvision, tremorsense, …). */
  export let senses: Record<string, number> = {};

  $: rows = [
    { label: 'Passive Perception', value: passives.perception },
    { label: 'Passive Insight', value: passives.insight },
    { label: 'Passive Investigation', value: passives.investigation }
  ];
  $: senseList = Object.entries(senses ?? {}).filter(([, ft]) => typeof ft === 'number' && ft > 0);
</script>

<section class="rounded-lg border border-slate-800 bg-slate-900/30 p-4" aria-label="Senses">
  <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Senses</h2>
  <ul class="space-y-1 text-sm">
    {#each rows as r}
      <li class="flex items-center gap-3">
        <span class="w-8 rounded border border-slate-700 bg-slate-950/50 text-center font-mono">{r.value}</span>
        <span class="text-xs uppercase tracking-wide text-slate-400">{r.label}</span>
      </li>
    {/each}
  </ul>
  {#if senseList.length > 0}
    <p class="mt-2 text-sm text-slate-300">
      {senseList.map(([name, ft]) => `${titleCase(name)} ${ft} ft.`).join(', ')}
    </p>
  {/if}
</section>
