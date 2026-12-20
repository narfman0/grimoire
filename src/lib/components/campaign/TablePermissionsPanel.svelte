<script lang="ts">
  // The DM's table permissions, shared by the campaign page and the table
  // view's settings. Allow-by-default: a fresh campaign stores nothing and
  // everyone can roll, plan and adjust anyone's PC. These switches only ever
  // take capability away, which is why each one says what it costs.
  import { createEventDispatcher } from 'svelte';
  import { api } from '$lib/client/api';
  import type { TablePermissions } from '$lib/dashboard/types';

  export let code: string;
  export let permissions: TablePermissions;

  const dispatch = createEventDispatcher<{ changed: TablePermissions }>();
  let busy = false;

  const ROWS = [
    {
      key: 'editOthersVitals' as const,
      label: "Adjust other players' HP, slots, resources and conditions",
      off: "Only a character's owner (and the DM) can change its HP, temp HP, spell slots, class resources, hit dice, conditions, death saves, concentration or inspiration — on the table view or in an encounter."
    },
    {
      key: 'planForOthers' as const,
      label: "Set other players' planned action and action economy",
      off: "Only a character's owner (and the DM) can broadcast its plan or mark its action, bonus action, reaction and movement used."
    },
    {
      key: 'actForOthers' as const,
      label: 'Roll and resolve for other players',
      off: "Only a character's owner (and the DM) can log its actions."
    }
  ];

  async function set(key: keyof TablePermissions, allowed: boolean) {
    busy = true;
    const before = permissions;
    permissions = { ...permissions, [key]: allowed };
    try {
      await api.patch(`/api/campaigns/${code}`, { permissions: { [key]: allowed } });
      dispatch('changed', permissions);
    } catch {
      // api() already toasted; show server truth again
      permissions = before;
    } finally {
      busy = false;
    }
  }
</script>

<div data-testid="table-permissions">
  <h2 class="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-400">Table permissions</h2>
  <p class="mb-3 text-xs text-slate-500">
    Everything is allowed by default, so the whole table can help run a fight. Turn something off to
    restrict it to the character's owner. Monsters are always yours alone — no setting here hands a
    player the enemy side.
  </p>
  <ul class="space-y-2">
    {#each ROWS as row (row.key)}
      {@const allowed = permissions[row.key]}
      <li class="flex items-start gap-2">
        <input
          id={`perm-${row.key}`}
          type="checkbox"
          class="mt-0.5"
          checked={allowed}
          disabled={busy}
          on:change={(e) => set(row.key, e.currentTarget.checked)}
        />
        <label class="text-sm" for={`perm-${row.key}`}>
          <span class="text-slate-300">{row.label}</span>
          {#if !allowed}
            <span class="ml-1 rounded bg-amber-900/50 px-1 text-[10px] uppercase text-amber-300">restricted</span>
            <span class="block text-xs text-slate-500">{row.off}</span>
          {/if}
        </label>
      </li>
    {/each}
  </ul>
</div>
