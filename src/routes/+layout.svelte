<script lang="ts">
  import '../app.css';
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { toasts } from '$lib/client/errors';
  import { api } from '$lib/client/api';
  import ConfirmHost from '$lib/components/ui/ConfirmHost.svelte';
  import DiceTray from '$lib/components/dice/DiceTray.svelte';
  import FeedbackDialog from '$lib/components/FeedbackDialog.svelte';
  import { liveEncounterRound, roundFor } from '$lib/client/encounter-round';
  import type { LayoutData } from './$types';
  export let data: LayoutData;

  let loggingOut = false;
  let homebrewOpen = false;
  let feedbackOpen = false;

  async function logout() {
    loggingOut = true;
    try {
      await api.post('/api/auth/logout');
      window.location.href = '/login';
    } catch {
      // api() already toasted
    } finally {
      loggingOut = false;
    }
  }

  $: campaign = $page.data.campaign as { code: string; name: string } | undefined;
  /** Set on encounter routes; lets the dice tray offer "share to table". */
  $: encounterContext = $page.data.encounter as { id: string; round: number } | undefined;

  let resendBusy = false;
  let resendDone = false;

  async function resendVerify() {
    resendBusy = true;
    try {
      await api.post('/api/auth/resend-verify');
      resendDone = true;
    } catch {
      // api() already toasted
    } finally {
      resendBusy = false;
    }
  }
</script>

<div class="flex min-h-screen flex-col">
  <header class="border-b border-slate-800 bg-slate-900/50">
    <nav class="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 text-sm">
      <div class="flex min-w-0 items-center gap-2">
        <a href="/" class="flex shrink-0 items-center gap-2 text-lg font-semibold tracking-wide">
          <img src="/grimoire-icon-32.png" alt="" class="h-7 w-7 rounded" aria-hidden="true" />
          Grimoire
        </a>
        {#if campaign}
          <span class="shrink-0 text-slate-600">·</span>
          <a
            class="truncate text-sm text-slate-300 hover:text-emerald-300"
            href={`/c/${campaign.code}`}
            title={campaign.name}
          >
            {campaign.name}
          </a>
        {/if}
      </div>
      <div class="flex items-center gap-3 text-slate-400">
        {#if data.user}
          <a href="/maps" class="text-xs hover:text-slate-200">Maps</a>
          <!-- Homebrew menu: admin-only until feature is opened up. -->
          {#if data.user?.isAdmin}
          <div class="relative">
            <button
              class="text-xs hover:text-slate-200"
              on:click={() => (homebrewOpen = !homebrewOpen)}
              on:blur={() => setTimeout(() => (homebrewOpen = false), 200)}
              aria-haspopup="true"
              aria-expanded={homebrewOpen}
            >Homebrew</button>
            {#if homebrewOpen}
              <div class="absolute right-0 z-30 mt-1 w-44 rounded border border-slate-700 bg-slate-900 py-1 text-xs shadow-lg">
                <a class="block px-3 py-1 hover:bg-slate-800 hover:text-slate-100" href="/content/browse" on:mousedown|preventDefault={() => { homebrewOpen = false; goto('/content/browse'); }}>Browse content</a>
                <a class="block px-3 py-1 hover:bg-slate-800 hover:text-slate-100" href="/me/homebrew" on:mousedown|preventDefault={() => { homebrewOpen = false; goto('/me/homebrew'); }}>My library</a>
                <a class="block px-3 py-1 hover:bg-slate-800 hover:text-slate-100" href="/me/homebrew/subscriptions" on:mousedown|preventDefault={() => { homebrewOpen = false; goto('/me/homebrew/subscriptions'); }}>My subscriptions</a>
                <a class="block border-t border-slate-800 px-3 py-1 text-amber-300 hover:bg-slate-800" href="/admin/reports" on:mousedown|preventDefault={() => { homebrewOpen = false; goto('/admin/reports'); }}>Admin · reports</a>
                <a class="block px-3 py-1 text-amber-300 hover:bg-slate-800" href="/admin/feedback" on:mousedown|preventDefault={() => { homebrewOpen = false; goto('/admin/feedback'); }}>Admin · feedback</a>
              </div>
            {/if}
          </div>
          {/if}
          <button class="text-xs hover:text-slate-200" on:click={() => (feedbackOpen = true)}>Feedback</button>
          <a
            href="/notifications"
            class="relative hover:text-slate-200"
            aria-label={data.notificationsUnread > 0
              ? `Notifications, ${data.notificationsUnread} unread`
              : 'Notifications'}
            title="Notifications"
          >
            <svg viewBox="0 0 20 20" fill="currentColor" class="h-4 w-4" aria-hidden="true">
              <path
                d="M10 2a5 5 0 0 0-5 5v2.6l-1.3 2.6A1 1 0 0 0 4.6 14h10.8a1 1 0 0 0 .9-1.4L15 9.6V7a5 5 0 0 0-5-5Zm0 16a2.5 2.5 0 0 1-2.45-2h4.9A2.5 2.5 0 0 1 10 18Z"
              />
            </svg>
            {#if data.notificationsUnread > 0}
              <span
                class="absolute -right-2 -top-1.5 min-w-[1rem] rounded-full bg-emerald-600 px-1 text-center text-[10px] font-semibold leading-4 text-white"
                aria-hidden="true">{data.notificationsUnread > 99 ? '99+' : data.notificationsUnread}</span
              >
            {/if}
          </a>
          <a href="/me/change-password" class="font-mono text-xs hover:text-slate-200">{data.user.username}</a>
          <button
            class="rounded border border-slate-700 px-2 py-0.5 text-xs hover:text-slate-200 disabled:opacity-40"
            on:click={logout}
            disabled={loggingOut}
          >
            Log out
          </button>
        {:else}
          <a class="text-xs hover:text-slate-200" href="/login">Log in</a>
          <a class="text-xs hover:text-slate-200" href="/signup">Sign up</a>
        {/if}
      </div>
    </nav>
  </header>
  {#if data.user && data.user.email && !data.user.emailVerified}
    <div class="border-b border-amber-800/60 bg-amber-950/40 px-4 py-2 text-center text-xs text-amber-300">
      Please verify your email address ({data.user.email}).
      <button
        class="ml-2 underline hover:text-amber-200"
        on:click={resendVerify}
        disabled={resendBusy || resendDone}
      >
        {resendDone ? 'Email sent!' : resendBusy ? 'Sending…' : 'Resend email'}
      </button>
    </div>
  {/if}
  <!-- Dashboard pages (spectator / table view) opt into a wider canvas via
       `wide: true` in their page data — a landscape tablet has the room. -->
  <main class="mx-auto w-full {$page.data.wide ? 'max-w-7xl' : 'max-w-5xl'} flex-1 px-4 py-8">
    <slot />
  </main>
  <ConfirmHost />
  {#if feedbackOpen}
    <FeedbackDialog page={$page.route.id ?? undefined} on:close={() => (feedbackOpen = false)} />
  {/if}
  <!-- Available to every role on every page: before this, TurnControls' bar
       was the only roller in the app and it was gated on DM + live encounter,
       so a player could not roll a d20 anywhere. Encounter context is read
       here and passed down, keeping the tray itself presentational. -->
  <DiceTray
    encounter={data.user && encounterContext
      ? {
          id: encounterContext.id,
          round: roundFor(encounterContext.id, encounterContext.round, $liveEncounterRound)
        }
      : null}
    myParticipantIds={($page.data.myParticipantIds as string[] | undefined) ?? []}
  />
  {#if $toasts.length > 0}
    <div class="fixed bottom-4 right-4 z-50 flex flex-col gap-2">
      {#each $toasts as t (t.id)}
        <div class="flex items-start gap-2 rounded-lg border border-red-700 bg-red-950/90 px-4 py-3 text-sm text-red-200 shadow-lg">
          <span class="flex-1">{t.message}{#if t.requestId}<span class="ml-1 font-mono text-[10px] text-red-400">({t.requestId.slice(0, 8)})</span>{/if}</span>
          <button class="text-red-400 hover:text-red-200" on:click={() => toasts.dismiss(t.id)}>✕</button>
        </div>
      {/each}
    </div>
  {/if}
</div>
