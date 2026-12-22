<!--
  One party member on the party dashboard. Read-only for spectators; on the
  table view, members who may write get controls that dispatch vitals ops
  (see $lib/rules/vitals-ops) — the wrapper sends them and owns the
  optimistic state, so `member` here is already the optimistic view.

  Collapsed: HP bar, slot summary, conditions. Expanded (tap the header):
  every in-combat control. Names and numbers only — never pack prose.
-->
<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import HpBar from './HpBar.svelte';
  import { portraitThumb } from '$lib/portraits';
  import PoolPips from './PoolPips.svelte';
  import { COMMON_CONDITIONS } from '$lib/rules/conditions';
  import { zeroHpSaverChoices, type VitalsOp } from '$lib/rules/vitals-ops';
  import { confirmDialog } from '$lib/components/ui/confirm';
  import type { DashboardPartyMember } from '$lib/dashboard/types';

  export let member: DashboardPartyMember;
  export let canEditVitals = false;
  export let canEditEconomy = false;
  /** Pending ops for this character — shows a subtle "saving" dot. */
  export let pending = false;
  /** Someone else's change to flash ("−7 · Ann"); `id` restarts the flash. */
  export let flash: { id: number; text: string } | null = null;
  export let expanded = false;

  const dispatch = createEventDispatcher<{ ops: VitalsOp[] }>();
  const send = (...ops: VitalsOp[]) => dispatch('ops', ops);

  /** Typed HP amount; blank means 1. */
  let customAmount: number | undefined;
  let tempDraft: number | undefined;
  let setHpDraft: number | undefined;
  let concDraft = '';
  let addCondition = '';

  $: m = member;
  $: v = m.vitals;
  $: editable = canEditVitals && !!v;
  $: spent = v?.resourcesSpent ?? {};
  $: slotPools = m.pools.filter((p) => p.group === 'slot' || p.group === 'pact');
  $: otherPools = m.pools.filter((p) => p.group === 'class' || p.group === 'feature');
  $: actPools = m.pools.filter((p) => p.group === 'activation');
  /** Activations currently on (Rage → "Raging"). */
  $: activeNames = Object.entries(v?.activations ?? {})
    .filter(([, a]) => a.active)
    .map(([id]) => m.limits?.activations?.[id]?.name ?? id);
  $: exhaustion = v?.conditions.includes('exhaustion') ? (v.conditionStacks.exhaustion ?? 1) : 0;
  $: showDeathSaves = !!v && (v.currentHp <= 0 || !!v.deathSaves);
  $: amt = Math.max(1, Math.floor(Number(customAmount) || 1));
  $: addable = COMMON_CONDITIONS.filter((c) => !v?.conditions.includes(c));

  async function hpOp(kind: 'damage' | 'heal') {
    const amount = amt;
    customAmount = undefined;
    // A hit that drops them to 0 offers Relentless Endurance / Relentless
    // Rage first, as the sheet does; otherwise the damage op knocks them
    // out (Unconscious, Rage ends).
    if (kind === 'damage' && v && m.limits) {
      for (const { saver, ops } of zeroHpSaverChoices(v, m.limits, amount)) {
        const yes = await confirmDialog({
          title: `Use ${saver.name}?`,
          message: saver.save
            ? `This hit drops ${m.name} to 0 HP. Roll a ${saver.save.ability.toUpperCase()} save${saver.save.dc != null ? ` (DC ${saver.save.dc}, +5 per earlier use since the last rest)` : ''}. On a success, ${saver.name} leaves them at ${saver.setHpTo} HP.`
            : `This hit drops ${m.name} to 0 HP. ${saver.name} leaves them at ${saver.setHpTo} HP instead.`,
          confirmLabel: saver.save ? 'Save succeeded' : `Use ${saver.name}`,
          cancelLabel: 'No'
        });
        if (yes) {
          send(...ops);
          return;
        }
      }
    }
    send({ op: kind, amount });
  }

  function setHp() {
    if (!v || setHpDraft == null || !Number.isFinite(Number(setHpDraft))) return;
    send({ op: 'setHp', value: Math.max(0, Math.floor(Number(setHpDraft))), expected: v.currentHp });
    setHpDraft = undefined;
  }

  function grantTemp() {
    const n = Math.floor(Number(tempDraft));
    if (!Number.isFinite(n) || n < 0 || !v) return;
    send({ op: 'grantTempHp', amount: n });
    tempDraft = undefined;
  }

  function clearTemp() {
    if (!v || v.tempHp === 0) return;
    send({ op: 'setTempHp', value: 0, expected: v.tempHp });
  }

  function startConcentration() {
    const label = concDraft.trim();
    if (!label) return;
    send({ op: 'concentrate', label });
    concDraft = '';
  }

  function onAddCondition() {
    if (!addCondition) return;
    send({ op: 'addCondition', condition: addCondition });
    addCondition = '';
  }

  const btn =
    'rounded border border-slate-700 px-2 py-1 text-xs hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 disabled:opacity-40';
</script>

<article
  class="relative rounded-lg border border-slate-800 bg-slate-900/60 p-3"
  data-testid="party-member"
  data-character-id={m.id}
>
  <button
    type="button"
    class="mb-2 flex w-full items-start gap-2 rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
    aria-expanded={expanded}
    aria-label="{expanded ? 'Collapse' : 'Expand'} {m.name}"
    on:click={() => (expanded = !expanded)}
  >
    {#if m.portrait}
      <img src={portraitThumb(m.portrait)} alt="" loading="lazy" class="h-10 w-10 rounded object-cover" />
    {/if}
    <span class="min-w-0 flex-1">
      <span class="block truncate font-semibold text-slate-100">
        {m.name}
        {#if v?.heroicInspiration}<span class="text-amber-300" title="Heroic inspiration">★</span>{/if}
        {#if pending}<span class="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-sky-400 align-middle" title="Saving…"></span>{/if}
      </span>
      <span class="block truncate text-xs text-slate-400">{m.classLine}</span>
    </span>
    {#if m.ac != null}
      <span
        class="flex h-9 w-9 flex-col items-center justify-center rounded border border-slate-600 text-slate-100"
        title="Armor Class"
      >
        <span class="text-[9px] leading-none text-slate-400">AC</span>
        <span class="font-mono text-sm leading-none">{m.ac}</span>
      </span>
    {/if}
    <span class="text-xs text-slate-500" aria-hidden="true">{expanded ? '▾' : '▸'}</span>
  </button>

  {#key flash?.id}
    {#if flash}
      <span
        class="flash pointer-events-none absolute right-3 top-12 rounded bg-slate-950/90 px-2 py-0.5 text-xs font-semibold text-amber-200 shadow"
        role="status"
        data-testid="card-flash">{flash.text}</span
      >
    {/if}
  {/key}

  {#if m.hasSheet}
    <HpBar current={m.currentHp} max={m.maxHp} temp={m.tempHp} />
    {#if v?.form}
      <div class="mt-0.5 text-[11px] text-emerald-300">Form HP {v.form.currentHp}/{v.form.maxHp}</div>
    {/if}

    {#if editable}
      <div class="mt-2 flex items-center gap-1.5" data-testid="quick-hp">
        <button
          type="button"
          class="flex-1 rounded bg-red-700/70 px-3 py-2 text-sm font-semibold hover:bg-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
          aria-label="Damage {m.name} by {amt}"
          on:click={() => hpOp('damage')}>− {amt}</button
        >
        <input
          type="number"
          inputmode="numeric"
          min="1"
          class="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-2 text-center font-mono text-sm"
          placeholder="1"
          aria-label="HP amount for {m.name}"
          bind:value={customAmount}
        />
        <button
          type="button"
          class="flex-1 rounded bg-emerald-700/70 px-3 py-2 text-sm font-semibold hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          aria-label="Heal {m.name} by {amt}"
          on:click={() => hpOp('heal')}>+ {amt}</button
        >
      </div>
    {/if}

    {#if showDeathSaves && v}
      <div class="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300" data-testid="death-saves">
        <span>Death saves</span>
        <span class="text-emerald-300" aria-label="{v.deathSaves?.successes ?? 0} successes">{'●'.repeat(v.deathSaves?.successes ?? 0)}{'○'.repeat(3 - (v.deathSaves?.successes ?? 0))}</span>
        {#if editable}
          <button type="button" class={btn} aria-label="Add death save success" on:click={() => send({ op: 'deathSave', result: 'success', delta: 1 })}>+✓</button>
          <button type="button" class={btn} aria-label="Remove death save success" on:click={() => send({ op: 'deathSave', result: 'success', delta: -1 })}>−✓</button>
        {/if}
        <span class="text-red-300" aria-label="{v.deathSaves?.failures ?? 0} failures">{'●'.repeat(v.deathSaves?.failures ?? 0)}{'○'.repeat(3 - (v.deathSaves?.failures ?? 0))}</span>
        {#if editable}
          <button type="button" class={btn} aria-label="Add death save failure" on:click={() => send({ op: 'deathSave', result: 'failure', delta: 1 })}>+✗</button>
          <button type="button" class={btn} aria-label="Remove death save failure" on:click={() => send({ op: 'deathSave', result: 'failure', delta: -1 })}>−✗</button>
          {#if v.deathSaves}
            <button type="button" class={btn} on:click={() => send({ op: 'clearDeathSaves' })}>Clear</button>
          {/if}
        {/if}
      </div>
    {/if}

    {#if m.conditions.length > 0 || m.concentrating || activeNames.length > 0}
      <div class="mt-2 flex flex-wrap gap-1">
        {#each activeNames as name (name)}
          <span
            class="rounded border border-rose-700 bg-rose-900/30 px-1.5 py-0.5 text-[11px] font-semibold text-rose-200"
            data-testid="active-activation">{name === 'Rage' ? 'Raging' : `${name} active`}</span
          >
        {/each}
        {#if m.concentrating}
          <span class="rounded border border-violet-700 bg-violet-900/30 px-1.5 py-0.5 text-[11px] text-violet-200">
            ◎ {m.concentrating}
          </span>
        {/if}
        {#each m.conditions as c (c)}
          <span
            class="inline-flex items-center gap-1 rounded border border-amber-700 bg-amber-900/20 px-1.5 py-0.5 text-[11px] capitalize text-amber-200"
            data-testid="condition-chip"
          >
            {c}{#if c === 'exhaustion'}&nbsp;{exhaustion}{/if}
            {#if editable && expanded}
              <button
                type="button"
                class="rounded px-0.5 text-amber-400 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                aria-label="Remove {c} from {m.name}"
                on:click={() => send({ op: 'removeCondition', condition: c })}>×</button
              >
            {/if}
          </span>
        {/each}
      </div>
    {/if}

    {#if !expanded}
      {#if slotPools.length > 0}
        <!-- Slots stay tappable on the collapsed card: they change every round. -->
        <div class="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2" aria-label="Spell slots">
          {#each slotPools as p (p.key)}
            <PoolPips
              label={p.name}
              max={p.max}
              used={spent[p.key] ?? 0}
              editable={editable}
              tone={p.group === 'pact' ? 'text-violet-300' : 'text-sky-300'}
              on:spend={() => send({ op: 'spend', key: p.key })}
              on:restore={() => send({ op: 'restore', key: p.key })}
            />
          {/each}
        </div>
      {:else if m.spellSlots.length > 0}
        <div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-300" aria-label="Spell slots">
          {#each m.spellSlots as s}
            <span title="Level {s.level} slots: {s.max - s.used} of {s.max} left">
              <span class="text-slate-500">L{s.level}</span>
              <span class="tracking-tighter text-sky-300">{'●'.repeat(Math.max(0, s.max - s.used))}</span><span class="tracking-tighter text-slate-600">{'○'.repeat(Math.min(s.max, s.used))}</span>
            </span>
          {/each}
        </div>
      {/if}
      {#if m.resources.length > 0}
        <div class="mt-1 flex flex-wrap gap-x-3 text-[11px] text-slate-300">
          {#each m.resources as r (r.id)}
            <span>{r.name} <span class="font-mono text-slate-100">{r.current}/{r.max}</span></span>
          {/each}
        </div>
      {/if}
    {:else}
      <div class="mt-3 space-y-3 border-t border-slate-800 pt-3" data-testid="member-details">
        {#if editable && v}
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <label class="text-slate-400" for="temp-{m.id}">Temp HP</label>
            <input
              id="temp-{m.id}"
              type="number"
              inputmode="numeric"
              min="0"
              class="w-14 rounded border border-slate-700 bg-slate-950 px-1 py-1 text-center font-mono"
              placeholder={String(v.tempHp)}
              bind:value={tempDraft}
            />
            <button type="button" class={btn} on:click={grantTemp}>Grant</button>
            <button type="button" class={btn} disabled={v.tempHp === 0} on:click={clearTemp}>Clear</button>
            <span class="mx-1 text-slate-700">|</span>
            <label class="text-slate-400" for="sethp-{m.id}">Set HP</label>
            <input
              id="sethp-{m.id}"
              type="number"
              inputmode="numeric"
              min="0"
              class="w-14 rounded border border-slate-700 bg-slate-950 px-1 py-1 text-center font-mono"
              placeholder={String(v.currentHp)}
              bind:value={setHpDraft}
              on:keydown={(e) => e.key === 'Enter' && setHp()}
            />
            <button type="button" class={btn} on:click={setHp}>Set</button>
          </div>
        {/if}

        {#if slotPools.length > 0}
          <div class="space-y-1" aria-label="Spell slots">
            {#each slotPools as p (p.key)}
              <PoolPips
                label={p.name}
                max={p.max}
                used={spent[p.key] ?? 0}
                editable={editable}
                tone={p.group === 'pact' ? 'text-violet-300' : 'text-sky-300'}
                on:spend={() => send({ op: 'spend', key: p.key })}
                on:restore={() => send({ op: 'restore', key: p.key })}
              />
            {/each}
          </div>
        {/if}

        {#if otherPools.length > 0}
          <div class="space-y-1" aria-label="Resources">
            {#each otherPools as p (p.key)}
              <PoolPips
                label={p.name}
                max={p.max}
                used={spent[p.key] ?? 0}
                editable={editable}
                tone="text-amber-300"
                on:spend={() => send({ op: 'spend', key: p.key })}
                on:restore={() => send({ op: 'restore', key: p.key })}
              />
            {/each}
          </div>
        {/if}

        {#if actPools.length > 0 && v}
          <div class="space-y-1" aria-label="Activations">
            {#each actPools as p (p.key)}
              {@const st = v.activations?.[p.key]}
              {@const left = st?.usesRemaining ?? p.max}
              <div class="flex flex-wrap items-center gap-2">
                <PoolPips
                  label={p.name}
                  max={p.max}
                  used={Math.max(0, p.max - left)}
                  editable={editable}
                  tone="text-rose-300"
                  on:spend={() => send({ op: 'spendActivation', id: p.key })}
                  on:restore={() => send({ op: 'restoreActivation', id: p.key })}
                />
                {#if editable}
                  {#if st?.active}
                    <button type="button" class={btn} on:click={() => send({ op: 'activate', id: p.key, on: false })}>End {p.name}</button>
                  {:else}
                    {@const lim = m.limits?.activations?.[p.key]}
                    {@const needs =
                      lim?.requiresActivation && !v.activations?.[lim.requiresActivation]?.active
                        ? (m.limits?.activations?.[lim.requiresActivation]?.name ?? lim.requiresActivation)
                        : null}
                    <button
                      type="button"
                      class={btn}
                      disabled={left <= 0 || !!lim?.blocked || !!needs}
                      title={lim?.blocked
                        ? `Can't start while ${lim.blocked}`
                        : needs
                          ? `Needs ${needs} active`
                          : `Starts ${p.name} and spends a use`}
                      on:click={() => send({ op: 'activate', id: p.key, on: true, spendUse: true })}>Start {p.name}</button
                    >
                  {/if}
                {/if}
              </div>
            {/each}
          </div>
        {/if}

        {#if m.hitDice.length > 0 && v}
          <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Hit dice">
            {#each m.hitDice as h (h.classSlug)}
              {@const left = Math.max(0, h.total - (v.hitDiceSpent[h.classSlug] ?? 0))}
              <span class="flex items-center gap-1">
                <span class="text-slate-400">Hit dice{m.hitDice.length > 1 ? ` (${h.name})` : ''}</span>
                <span class="font-mono text-slate-100">{left}/{h.total}{h.die ? `d${h.die}` : ''}</span>
                {#if editable}
                  <button type="button" class={btn} aria-label="Spend a {h.name} hit die" disabled={left === 0} on:click={() => send({ op: 'spendHitDie', classSlug: h.classSlug })}>−</button>
                  <button type="button" class={btn} aria-label="Regain a {h.name} hit die" disabled={left >= h.total} on:click={() => send({ op: 'restoreHitDie', classSlug: h.classSlug })}>+</button>
                {/if}
              </span>
            {/each}
          </div>
        {/if}

        {#if editable && v}
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <label class="text-slate-400" for="cond-{m.id}">Condition</label>
            <select
              id="cond-{m.id}"
              class="rounded border border-slate-700 bg-slate-950 px-1 py-1 capitalize"
              bind:value={addCondition}
              on:change={onAddCondition}
            >
              <option value="">add…</option>
              {#each addable as c}<option value={c}>{c}</option>{/each}
            </select>
            <span class="ml-2 text-slate-400">Exhaustion</span>
            <button type="button" class={btn} aria-label="Lower exhaustion" disabled={exhaustion === 0} on:click={() => send({ op: 'conditionLevel', condition: 'exhaustion', delta: -1 })}>−</button>
            <span class="w-4 text-center font-mono" data-testid="exhaustion">{exhaustion}</span>
            <button type="button" class={btn} aria-label="Raise exhaustion" disabled={exhaustion >= 10} on:click={() => send({ op: 'conditionLevel', condition: 'exhaustion', delta: 1 })}>+</button>
          </div>

          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            {#if v.concentrating}
              <span class="text-violet-200">◎ {v.concentrating.label}</span>
              <button type="button" class={btn} on:click={() => send({ op: 'dropConcentration' })}>Drop concentration</button>
            {:else}
              <label class="text-slate-400" for="conc-{m.id}">Concentrating on</label>
              <input
                id="conc-{m.id}"
                class="w-28 rounded border border-slate-700 bg-slate-950 px-1.5 py-1"
                placeholder="spell"
                bind:value={concDraft}
                on:keydown={(e) => e.key === 'Enter' && startConcentration()}
              />
              <button type="button" class={btn} disabled={!concDraft.trim()} on:click={startConcentration}>Start</button>
            {/if}
            <label class="ml-auto inline-flex items-center gap-1">
              <input
                type="checkbox"
                checked={v.heroicInspiration}
                on:change={(e) => send({ op: 'inspiration', on: e.currentTarget.checked })}
              />
              <span>Heroic inspiration</span>
            </label>
          </div>
        {/if}

        {#if v && (canEditEconomy || v.economy.action || v.economy.bonusAction || v.economy.reaction || v.economy.movement > 0)}
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" aria-label="Action economy">
            {#each [['action', 'Action'], ['bonusAction', 'Bonus'], ['reaction', 'Reaction']] as [field, label]}
              {@const f = field as 'action' | 'bonusAction' | 'reaction'}
              <label class="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={v.economy[f]}
                  disabled={!canEditEconomy}
                  on:change={(e) => send({ op: 'economy', field: f, used: e.currentTarget.checked })}
                />
                <span>{label} used</span>
              </label>
            {/each}
            <span class="inline-flex items-center gap-1">
              <span class="text-slate-400">Moved</span>
              {#if canEditEconomy}
                <button type="button" class={btn} aria-label="Movement −5 ft" disabled={v.economy.movement === 0} on:click={() => send({ op: 'movement', delta: -5 })}>−5</button>
              {/if}
              <span class="font-mono" data-testid="movement">{v.economy.movement}{m.speed ? `/${m.speed}` : ''} ft</span>
              {#if canEditEconomy}
                <button type="button" class={btn} aria-label="Movement +5 ft" on:click={() => send({ op: 'movement', delta: 5 })}>+5</button>
              {/if}
            </span>
            {#if canEditEconomy}
              <button type="button" class={btn} on:click={() => send({ op: 'newRound' })}>New round</button>
            {/if}
          </div>
        {/if}

      </div>
    {/if}

    {#if m.inventory.length > 0}
      <details class="mt-2 text-xs">
        <summary class="cursor-pointer text-slate-400">Inventory ({m.inventory.length})</summary>
        <ul class="mt-1 space-y-0.5 text-slate-300">
          {#each m.inventory as item}
            <li>
              {item.name}
              {#if item.equipped}<span class="text-[10px] text-emerald-400">equipped</span>{/if}
              {#if item.attuned}<span class="text-[10px] text-violet-300">attuned</span>{/if}
              {#if item.charges != null}<span class="font-mono text-[10px] text-slate-400">{item.charges} ch</span>{/if}
            </li>
          {/each}
        </ul>
      </details>
    {/if}
  {:else}
    <p class="text-xs text-slate-500">No sheet yet.</p>
  {/if}
</article>

<style>
  .flash {
    animation: flash-out 3s ease-out forwards;
  }
  @keyframes flash-out {
    0% {
      opacity: 0;
      transform: translateY(4px);
    }
    10% {
      opacity: 1;
      transform: translateY(0);
    }
    75% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
</style>
