<script lang="ts">
  import { titleCase } from './sheet-model';

  export let armor: string[] = [];
  export let weapons: string[] = [];
  export let tools: string[] = [];
  export let languages: string[] = [];

  /** Category slugs read better pluralized ("Simple Weapons", "Light
   *  Armor"); individual slugs ("longsword") title-case as-is. */
  const WEAPON_CATEGORY: Record<string, string> = {
    simple: 'Simple Weapons',
    martial: 'Martial Weapons'
  };
  const ARMOR_CATEGORY: Record<string, string> = {
    light: 'Light Armor',
    medium: 'Medium Armor',
    heavy: 'Heavy Armor',
    shield: 'Shields',
    shields: 'Shields'
  };

  $: rows = [
    { label: 'Armor', items: (armor ?? []).map((a) => ARMOR_CATEGORY[a] ?? titleCase(a)) },
    { label: 'Weapons', items: (weapons ?? []).map((w) => WEAPON_CATEGORY[w] ?? titleCase(w)) },
    { label: 'Tools', items: (tools ?? []).map(titleCase) },
    { label: 'Languages', items: (languages ?? []).map(titleCase) }
  ];
</script>

<section class="rounded-lg border border-slate-800 bg-slate-900/30 p-4" aria-label="Proficiencies & Training">
  <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Proficiencies &amp; Training</h2>
  <dl class="space-y-2 text-sm">
    {#each rows as r}
      <div>
        <dt class="text-[11px] uppercase tracking-wide text-slate-500">{r.label}</dt>
        <dd class="text-slate-200">{r.items.length > 0 ? r.items.join(', ') : 'None'}</dd>
      </div>
    {/each}
  </dl>
</section>
