<script lang="ts">
  import type { SpellLevelGroup } from './sheet-model';

  export let groups: SpellLevelGroup[] = [];
  /** Spellcasting header: class, ability, save DC, attack bonus. */
  export let className = '';
  export let ability: string | null = null;
  export let saveDC: number | null = null;
  export let attackBonus: number | null = null;
  export let busy = false;
  export let onTogglePrepared: ((slug: string, prepared: boolean) => void) | null = null;

  const fmt = (n: number) => (n >= 0 ? `+${n}` : `${n}`);
</script>

<div id="sheet-spells" aria-label="Spells">
  <dl class="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="Spellcasting header">
    <div><dt class="text-[11px] uppercase tracking-wide text-slate-500">Spellcasting Class</dt><dd class="text-slate-200">{className || '—'}</dd></div>
    <div><dt class="text-[11px] uppercase tracking-wide text-slate-500">Ability</dt><dd class="text-slate-200">{ability ? ability.toUpperCase() : '—'}</dd></div>
    <div><dt class="text-[11px] uppercase tracking-wide text-slate-500">Spell Save DC</dt><dd class="font-mono text-slate-200">{saveDC ?? '—'}</dd></div>
    <div><dt class="text-[11px] uppercase tracking-wide text-slate-500">Spell Attack</dt><dd class="font-mono text-slate-200">{attackBonus != null ? fmt(attackBonus) : '—'}</dd></div>
  </dl>

  <div class="overflow-x-auto">
    <table class="w-full text-xs">
      <thead>
        <tr class="text-left text-[10px] uppercase tracking-wide text-slate-500">
          <th class="py-1 pr-2 font-normal">Prep</th>
          <th class="py-1 pr-2 font-normal">Spell Name</th>
          <th class="py-1 pr-2 font-normal">Source</th>
          <th class="py-1 pr-2 font-normal">Save/Atk</th>
          <th class="py-1 pr-2 font-normal">Effect</th>
          <th class="py-1 pr-2 font-normal">Time</th>
          <th class="py-1 pr-2 font-normal">Range</th>
          <th class="py-1 pr-2 font-normal">Comp</th>
          <th class="py-1 pr-2 font-normal">Duration</th>
          <th class="py-1 pr-2 font-normal">Book</th>
          <th class="py-1 font-normal">Notes</th>
        </tr>
      </thead>
      {#each groups as g (g.level)}
        <tbody data-testid="spell-level-{g.level}">
          <tr>
            <th colspan="11" class="border-t border-slate-700 pt-2 pb-1 text-left text-xs font-semibold {g.level < 0 ? 'text-amber-300' : 'text-emerald-300/80'}">
              {g.label}
              {#if g.slots}
                <span class="ml-2 font-normal text-slate-400">
                  {g.slots.max} Slots
                  <span class="font-mono tracking-widest" aria-label="{g.slots.max - g.slots.used} of {g.slots.max} slots left">{'●'.repeat(Math.max(0, g.slots.max - g.slots.used))}{'○'.repeat(Math.min(g.slots.max, g.slots.used))}</span>
                </span>
              {/if}
            </th>
          </tr>
          {#each g.rows as r (r.key)}
            <tr class="border-t border-slate-800/60 align-top">
              <td class="py-1 pr-2">
                {#if g.level < 0}
                  <span class="text-amber-300" title="No content row for this spell">?</span>
                {:else if r.prepared == null}
                  <span class="text-slate-500" title="Always available">●</span>
                {:else}
                  <input
                    type="checkbox"
                    checked={r.prepared}
                    disabled={busy || !onTogglePrepared}
                    aria-label="Prepared: {r.name}"
                    on:change={(e) => onTogglePrepared?.(r.slug, e.currentTarget.checked)}
                  />
                {/if}
              </td>
              <td class="py-1 pr-2 text-sm text-slate-200">{r.name}{#if r.ritual} <span class="text-[10px] text-sky-300">[R]</span>{/if}</td>
              <td class="py-1 pr-2 text-slate-300">{r.source}</td>
              <td class="py-1 pr-2 font-mono">{r.saveAtk}</td>
              <td class="py-1 pr-2 font-mono" data-testid="spell-effect">{r.effect}</td>
              <td class="py-1 pr-2 font-mono">{r.time}</td>
              <td class="py-1 pr-2">{r.range}</td>
              <td class="py-1 pr-2">{r.components}</td>
              <td class="py-1 pr-2">{r.duration}</td>
              <td class="py-1 pr-2 text-slate-400">{r.book}</td>
              <td class="py-1 text-slate-400">{r.notes}</td>
            </tr>
          {/each}
        </tbody>
      {/each}
    </table>
  </div>
</div>
