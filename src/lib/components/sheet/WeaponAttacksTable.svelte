<script lang="ts">
  import type { AttackRow } from './sheet-model';

  export let rows: AttackRow[] = [];
</script>

<section class="rounded-lg border border-slate-800 bg-slate-900/30 p-4" aria-label="Weapon Attacks & Cantrips">
  <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Weapon Attacks &amp; Cantrips</h2>
  {#if rows.length === 0}
    <p class="text-xs text-slate-500">No attacks.</p>
  {:else}
    <table class="w-full text-sm">
      <thead>
        <tr class="text-left text-[11px] uppercase tracking-wide text-slate-500">
          <th class="py-1 pr-2 font-normal">Name</th>
          <th class="py-1 pr-2 font-normal">Hit / DC</th>
          <th class="py-1 pr-2 font-normal">Damage / Type</th>
          <th class="py-1 font-normal">Notes</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-slate-800">
        {#each rows as r (r.id)}
          <tr class={r.unavailable ? 'opacity-40' : ''} title={r.unavailable ?? ''}>
            <td class="py-1 pr-2 text-slate-200">
              {r.name}
              {#if r.imbuedBy}<span
                  class="ml-1 rounded border border-emerald-700 bg-emerald-950/40 px-1 text-[9px] uppercase tracking-wide text-emerald-300"
                  title="{r.imbuedBy} is active on this weapon">{r.imbuedBy} active</span
                >{/if}
            </td>
            <td class="py-1 pr-2 font-mono">
              {r.hit}
              {#if r.advantage}<span
                  class="ml-1 rounded border border-emerald-700 px-1 text-[9px] uppercase tracking-wide text-emerald-300"
                  title="Advantage on this attack roll">ADV</span
                >{/if}
            </td>
            <td class="py-1 pr-2 font-mono">
              {r.damage}
              {#if r.versatile}
                <div class="text-xs text-slate-400" title="Versatile: damage when held with two hands">{r.versatile} (two-handed)</div>
              {/if}
            </td>
            <td class="py-1 text-xs text-slate-400">{r.notes}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>
