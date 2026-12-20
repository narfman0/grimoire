<script lang="ts">
  import { COINS, fmtWeight, type Coin, type InventoryRow } from './sheet-model';

  export let currency: Partial<Record<Coin, number>> = {};
  export let weightCarried = 0;
  export let encumbered = 0;
  export let pushDragLift = 0;
  export let rows: InventoryRow[] = [];
  export let attunementMax = 3;
  export let busy = false;
  export let onCurrency: ((coin: Coin, value: number) => void) | null = null;
  export let onAddCustom: ((item: { name: string; quantity: number; weight: number | null }) => void) | null = null;

  $: attuned = rows.filter((r) => r.attuned);

  function coinChange(coin: Coin, e: Event) {
    const raw = Number((e.currentTarget as HTMLInputElement).value);
    const value = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
    onCurrency?.(coin, value);
  }

  let customName = '';
  let customQty = 1;
  let customWeight: number | null = null;
  function addCustom() {
    const name = customName.trim();
    if (!name) return;
    onAddCustom?.({
      name,
      quantity: Math.max(1, Math.floor(customQty || 1)),
      weight: customWeight != null && customWeight > 0 ? customWeight : null
    });
    customName = '';
    customQty = 1;
    customWeight = null;
  }
</script>

<div class="mb-4 grid gap-4 md:grid-cols-3">
  <div aria-label="Currency">
    <h3 class="mb-1 text-[11px] uppercase tracking-wide text-slate-500">Currency</h3>
    <div class="grid grid-cols-5 gap-1">
      {#each COINS as coin}
        <label class="text-center text-xs">
          <span class="block uppercase text-slate-400">{coin}</span>
          <input
            type="number"
            min="0"
            class="w-full rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-center font-mono"
            value={currency?.[coin] ?? 0}
            disabled={busy || !onCurrency}
            aria-label={coin.toUpperCase()}
            on:change={(e) => coinChange(coin, e)}
          />
        </label>
      {/each}
    </div>
  </div>

  <dl class="grid grid-cols-3 gap-2 text-center text-xs" aria-label="Carrying">
    <div class="rounded border border-slate-800 p-1">
      <dt class="uppercase tracking-wide text-slate-500">Weight Carried</dt>
      <dd class="font-mono text-base text-slate-200">{weightCarried} lb.</dd>
    </div>
    <div class="rounded border border-slate-800 p-1 {weightCarried > encumbered ? 'border-amber-700' : ''}">
      <dt class="uppercase tracking-wide text-slate-500">Encumbered</dt>
      <dd class="font-mono text-base text-slate-200">{encumbered} lb.</dd>
    </div>
    <div class="rounded border border-slate-800 p-1">
      <dt class="uppercase tracking-wide text-slate-500">Push/Drag/Lift</dt>
      <dd class="font-mono text-base text-slate-200">{pushDragLift} lb.</dd>
    </div>
  </dl>

  <div aria-label="Attuned Magic Items">
    <h3 class="mb-1 text-[11px] uppercase tracking-wide text-slate-500">
      Attuned Magic Items <span class="font-mono normal-case text-slate-400">{attuned.length} / {attunementMax}</span>
    </h3>
    {#if attuned.length === 0}
      <p class="text-xs text-slate-600">None</p>
    {:else}
      <ul class="text-sm text-slate-200">
        {#each attuned as r (r.index)}
          <li class="flex justify-between gap-2">
            <span>{r.name}</span>
            <span class="text-xs text-slate-500">{fmtWeight(r.totalWeight)}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

{#if onAddCustom}
  <form class="mb-3 flex flex-wrap items-end gap-2 text-xs" on:submit|preventDefault={addCustom} aria-label="Add custom item">
    <label>
      <span class="block text-slate-500">Custom item</span>
      <input class="w-56 rounded border border-slate-700 bg-slate-950 px-2 py-1" maxlength="200" placeholder="e.g. Lucky coin" bind:value={customName} />
    </label>
    <label>
      <span class="block text-slate-500">Qty</span>
      <input type="number" min="1" class="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1" bind:value={customQty} />
    </label>
    <label>
      <span class="block text-slate-500">Weight (lb, each)</span>
      <input type="number" min="0" step="0.1" class="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1" bind:value={customWeight} />
    </label>
    <button type="submit" class="rounded border border-slate-600 px-2 py-1 hover:bg-slate-800 disabled:opacity-40" disabled={busy || !customName.trim()}>
      + Add custom
    </button>
  </form>
{/if}
