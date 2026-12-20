<!--
  Personal API tokens: let a script act as you without your password.
  A token is shown once, here, right after it is made; the server keeps only
  its hash.
-->
<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import { api } from '$lib/client/api';
  import type { PageData } from './$types';

  export let data: PageData;

  let name = '';
  let chosen: string[] = data.scopes.slice(0, 1).map((s) => s.name);
  let expiresInDays = '365';
  let busy = false;
  let made: { name: string; token: string } | null = null;
  let copied = false;

  const day = (ms: number) => new Date(ms).toLocaleDateString();
  const label = (scope: string) => data.scopes.find((s) => s.name === scope)?.label ?? scope;

  async function create() {
    if (busy) return;
    busy = true;
    try {
      const res = await api.post<{ name: string; token: string }>('/api/auth/tokens', {
        name,
        scopes: chosen,
        ...(expiresInDays ? { expiresInDays: Number(expiresInDays) } : {})
      });
      made = { name: res.name, token: res.token };
      copied = false;
      name = '';
      await invalidateAll();
    } catch {
      /* the api helper has already shown the error */
    } finally {
      busy = false;
    }
  }

  async function revoke(id: string, tokenName: string) {
    if (!confirm(`Revoke “${tokenName}”? Anything using it stops working at once.`)) return;
    try {
      await api.del(`/api/auth/tokens/${id}`);
      await invalidateAll();
    } catch {
      /* shown by the api helper */
    }
  }

  async function copy() {
    if (!made) return;
    await navigator.clipboard.writeText(made.token);
    copied = true;
  }
</script>

<svelte:head>
  <title>API tokens — Grimoire</title>
</svelte:head>

<section class="mx-auto max-w-2xl">
  <p class="mb-2 text-xs text-slate-400">
    <a class="hover:text-slate-200" href="/me/change-password">Password</a> · <span class="text-slate-200">API tokens</span> · <a class="hover:text-slate-200" href="/me/feedback">My feedback</a>
  </p>
  <h1 class="mb-1 text-2xl font-semibold">API tokens</h1>
  <p class="mb-4 text-sm text-slate-400">
    A token lets a script act as you without your password. It can do only what you tick below, and you can revoke it
    here at any time.
  </p>

  {#if made}
    <div class="mb-6 rounded border border-emerald-800 bg-emerald-950/60 px-4 py-3 text-sm text-emerald-100">
      <p class="mb-2">
        Token “{made.name}” is ready. Copy it now: it is not stored and will not be shown again.
      </p>
      <div class="flex items-center gap-2">
        <code class="min-w-0 flex-1 break-all rounded bg-slate-950 px-2 py-1 font-mono text-xs" data-testid="new-token"
          >{made.token}</code
        >
        <button type="button" class="rounded bg-emerald-700 px-3 py-1 text-xs font-medium" on:click={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <button type="button" class="mt-2 text-xs text-emerald-300 hover:text-emerald-100" on:click={() => (made = null)}>
        I have saved it
      </button>
    </div>
  {/if}

  <form on:submit|preventDefault={create} class="space-y-4 rounded-lg border border-slate-800 bg-slate-900/40 p-5">
    <label class="block text-sm">
      <span class="mb-1 block text-slate-400">Name (what will use it)</span>
      <input
        bind:value={name}
        class="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2"
        placeholder="e.g. pack publisher on my server"
        maxlength="60"
        required
      />
    </label>

    <fieldset class="text-sm">
      <legend class="mb-1 text-slate-400">It may</legend>
      {#each data.scopes as scope}
        <label class="flex items-start gap-2">
          <input type="checkbox" class="mt-1" bind:group={chosen} value={scope.name} />
          <span>
            <span class="font-medium">{scope.label}</span>
            <span class="block text-xs text-slate-400">{scope.description}</span>
          </span>
        </label>
      {/each}
    </fieldset>

    <label class="block text-sm">
      <span class="mb-1 block text-slate-400">Expires</span>
      <select bind:value={expiresInDays} class="rounded border border-slate-700 bg-slate-950 px-3 py-2">
        <option value="30">in 30 days</option>
        <option value="90">in 90 days</option>
        <option value="365">in a year</option>
        <option value="">never</option>
      </select>
    </label>

    <button
      class="rounded bg-emerald-600 px-4 py-2 font-medium disabled:opacity-50"
      disabled={busy || !name.trim() || chosen.length === 0}
    >
      Make token
    </button>
  </form>

  <h2 class="mb-2 mt-8 text-lg font-semibold">Your tokens</h2>
  {#if data.tokens.length === 0}
    <p class="text-sm text-slate-400">None yet.</p>
  {:else}
    <ul class="divide-y divide-slate-800 rounded-lg border border-slate-800">
      {#each data.tokens as token (token.id)}
        <li class="flex items-center gap-3 px-4 py-3 text-sm">
          <div class="min-w-0 flex-1">
            <p class="truncate font-medium">{token.name}</p>
            <p class="text-xs text-slate-400">
              <code class="font-mono">{token.prefix}…</code> · {token.scopes.map(label).join(', ') || 'no access'} · made {day(
                token.createdAt
              )} ·
              {token.lastUsedAt ? `last used ${day(token.lastUsedAt)}` : 'never used'} ·
              {#if token.expiresAt === null}
                never expires
              {:else if token.expiresAt <= Date.now()}
                <span class="text-red-300">expired {day(token.expiresAt)}</span>
              {:else}
                expires {day(token.expiresAt)}
              {/if}
            </p>
          </div>
          <button
            type="button"
            class="rounded border border-red-900 px-3 py-1 text-xs text-red-200 hover:bg-red-950"
            on:click={() => revoke(token.id, token.name)}
          >
            Revoke
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>
