// How a feedback status reads to a player and to the owner.

export const PLAYER_STATUS: Record<string, string> = {
  new: 'Received',
  queued: 'Being worked on',
  working: 'Being worked on',
  'needs-owner': 'Waiting for a person',
  ready: 'Fix coming soon',
  idea: 'Noted as an idea',
  fixed: 'Fixed',
  closed: 'Closed'
};

export const STATUS_STYLE: Record<string, string> = {
  new: 'border-sky-800 text-sky-300',
  queued: 'border-violet-800 text-violet-300',
  working: 'border-violet-800 text-violet-300',
  'needs-owner': 'border-amber-800 text-amber-300',
  ready: 'border-teal-700 text-teal-300',
  idea: 'border-slate-700 text-slate-300',
  fixed: 'border-emerald-800 text-emerald-300',
  closed: 'border-slate-800 text-slate-500'
};
