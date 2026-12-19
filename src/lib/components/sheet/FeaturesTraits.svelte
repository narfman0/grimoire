<script lang="ts">
  import type { FeatureSection } from './sheet-model';

  export let sections: FeatureSection[] = [];
</script>

<section id="sheet-features" class="mb-6 rounded-lg border border-slate-800 bg-slate-900/30 p-4" aria-label="Features & Traits">
  <h2 class="mb-3 text-sm font-semibold text-slate-200">Features &amp; Traits</h2>
  <div class="grid gap-4 md:grid-cols-2">
    {#each sections.filter((s) => s.entries.length > 0) as section (section.key)}
      <div data-testid="features-{section.key}">
        <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-300/80">{section.title}</h3>
        <ul class="divide-y divide-slate-800/70 text-sm">
          {#each section.entries as e (e.key)}
            <li class="py-1">
              <div class="flex flex-wrap items-baseline gap-x-2">
                <span class="font-medium text-slate-200">{e.name}</span>
                {#if e.level != null}
                  <span class="text-[11px] text-slate-500">L{e.level}</span>
                {/if}
                {#if e.source}
                  <span class="text-[11px] text-slate-500">· {e.source}</span>
                {/if}
                {#each e.badges as b}
                  <span class="rounded border border-amber-800/60 bg-amber-950/30 px-1 text-[10px] text-amber-200">{b}</span>
                {/each}
              </div>
              {#if e.choices.length > 0}
                <div class="text-xs text-emerald-300/80">{e.choices.join(' · ')}</div>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/each}
  </div>
</section>
