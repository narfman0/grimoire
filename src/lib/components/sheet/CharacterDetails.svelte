<script context="module" lang="ts">
  import type { CharacterDetails } from '$lib/rules/types';

  export type DetailsPatch = {
    details: CharacterDetails;
    alignment: string;
    advancement: { mode: 'milestone' | 'xp'; xp?: number } | null;
  };

  /** Short single-line fields (the PDF page 5 header boxes). Alignment
   *  sits between Weight and Faith like the PDF but is stored on the
   *  document's existing `alignment`. */
  export const SHORT_FIELDS: Array<{ key: keyof CharacterDetails; label: string }> = [
    { key: 'gender', label: 'Gender' },
    { key: 'age', label: 'Age' },
    { key: 'size', label: 'Size' },
    { key: 'height', label: 'Height' },
    { key: 'weight', label: 'Weight' },
    { key: 'faith', label: 'Faith' },
    { key: 'skin', label: 'Skin' },
    { key: 'eyes', label: 'Eyes' },
    { key: 'hair', label: 'Hair' }
  ];

  export const LONG_FIELDS: Array<{ key: keyof CharacterDetails; label: string }> = [
    { key: 'personalityTraits', label: 'Personality Traits' },
    { key: 'ideals', label: 'Ideals' },
    { key: 'bonds', label: 'Bonds' },
    { key: 'flaws', label: 'Flaws' },
    { key: 'appearance', label: 'Character Appearance' },
    { key: 'alliesAndOrganizations', label: 'Allies & Organizations' },
    { key: 'enemies', label: 'Enemies' },
    { key: 'backstory', label: 'Character Backstory' },
    { key: 'additionalNotes', label: 'Additional Notes' }
  ];

  /** "neutral-good" / "NG" → "Neutral Good". */
  export function alignmentLabel(a: string | undefined | null): string {
    if (!a) return '';
    const abbr: Record<string, string> = {
      LG: 'Lawful Good', NG: 'Neutral Good', CG: 'Chaotic Good',
      LN: 'Lawful Neutral', N: 'Neutral', TN: 'True Neutral', CN: 'Chaotic Neutral',
      LE: 'Lawful Evil', NE: 'Neutral Evil', CE: 'Chaotic Evil'
    };
    if (abbr[a.toUpperCase()]) return abbr[a.toUpperCase()];
    return a
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(' ');
  }
</script>

<script lang="ts">
  export let details: CharacterDetails = {};
  export let alignment: string | undefined = undefined;
  export let advancement: { mode: 'milestone' | 'xp'; xp?: number } | undefined = undefined;
  export let busy = false;
  /** Absent on read-only surfaces — no Edit button. */
  export let onSave: ((patch: DetailsPatch) => void | Promise<void>) | null = null;

  let editing = false;
  let draft: CharacterDetails = {};
  let draftAlignment = '';
  let draftMode: 'none' | 'milestone' | 'xp' = 'none';
  let draftXp = 0;

  function startEdit() {
    draft = { ...(details ?? {}) };
    draftAlignment = alignment ?? '';
    draftMode = advancement?.mode ?? 'none';
    draftXp = advancement?.xp ?? 0;
    editing = true;
  }

  async function save() {
    const clean: CharacterDetails = {};
    for (const f of [...SHORT_FIELDS, ...LONG_FIELDS]) {
      const v = draft[f.key];
      if (typeof v === 'string' && v.trim()) clean[f.key] = v;
    }
    await onSave?.({
      details: clean,
      alignment: draftAlignment.trim(),
      advancement:
        draftMode === 'none'
          ? null
          : draftMode === 'xp'
            ? { mode: 'xp', xp: Math.max(0, Math.floor(draftXp || 0)) }
            : { mode: 'milestone' }
    });
    editing = false;
  }
</script>

<section id="sheet-details" class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4" aria-label="Character Details">
  <div class="mb-3 flex items-baseline justify-between">
    <h2 class="text-sm font-semibold text-slate-200">Character Details</h2>
    {#if onSave && !editing}
      <button class="text-xs text-slate-400 hover:text-emerald-300" disabled={busy} on:click={startEdit}>✎ edit</button>
    {/if}
  </div>

  {#if editing}
    <form on:submit|preventDefault={save} class="space-y-3 text-xs">
      <div class="grid grid-cols-2 gap-2 md:grid-cols-5">
        {#each SHORT_FIELDS as f}
          <label>
            <span class="block uppercase tracking-wide text-slate-500">{f.label}</span>
            <input class="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1" maxlength="200" bind:value={draft[f.key]} />
          </label>
        {/each}
        <label>
          <span class="block uppercase tracking-wide text-slate-500">Alignment</span>
          <input class="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1" maxlength="60" bind:value={draftAlignment} />
        </label>
        <label>
          <span class="block uppercase tracking-wide text-slate-500">Advancement</span>
          <select class="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1" bind:value={draftMode}>
            <option value="none">—</option>
            <option value="milestone">Milestone</option>
            <option value="xp">Experience points</option>
          </select>
        </label>
        {#if draftMode === 'xp'}
          <label>
            <span class="block uppercase tracking-wide text-slate-500">XP</span>
            <input type="number" min="0" class="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1" bind:value={draftXp} />
          </label>
        {/if}
      </div>
      <div class="grid gap-2 md:grid-cols-2">
        {#each LONG_FIELDS as f}
          <label>
            <span class="block uppercase tracking-wide text-slate-500">{f.label}</span>
            <textarea class="h-24 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1" maxlength="20000" bind:value={draft[f.key]}></textarea>
          </label>
        {/each}
      </div>
      <div class="flex gap-2">
        <button type="submit" class="rounded bg-emerald-600 px-3 py-1 font-medium hover:bg-emerald-500 disabled:opacity-40" disabled={busy}>Save</button>
        <button type="button" class="rounded border border-slate-700 px-3 py-1 hover:bg-slate-800" on:click={() => (editing = false)}>Cancel</button>
      </div>
    </form>
  {:else}
    <dl class="mb-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm md:grid-cols-5">
      {#each SHORT_FIELDS.slice(0, 5) as f}
        <div><dt class="text-[11px] uppercase tracking-wide text-slate-500">{f.label}</dt><dd class="text-slate-200">{details?.[f.key] || '—'}</dd></div>
      {/each}
      <div><dt class="text-[11px] uppercase tracking-wide text-slate-500">Alignment</dt><dd class="text-slate-200">{alignmentLabel(alignment) || '—'}</dd></div>
      {#each SHORT_FIELDS.slice(5) as f}
        <div><dt class="text-[11px] uppercase tracking-wide text-slate-500">{f.label}</dt><dd class="text-slate-200">{details?.[f.key] || '—'}</dd></div>
      {/each}
    </dl>
    <div class="grid gap-3 md:grid-cols-2">
      {#each LONG_FIELDS as f}
        <div data-testid="detail-{f.key}">
          <h3 class="text-[11px] uppercase tracking-wide text-slate-500">{f.label}</h3>
          <p class="whitespace-pre-wrap text-sm text-slate-200">{details?.[f.key] || '—'}</p>
        </div>
      {/each}
    </div>
  {/if}
</section>
