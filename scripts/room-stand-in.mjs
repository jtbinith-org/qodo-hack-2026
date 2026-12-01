// A stand-in for the room server (#180). Stub: the tests come first, so they fail on what it does, not on an import
export const STAND_IN_LAG = 30, STAND_IN_PRESENCE_LAG = 100, STAND_IN_SUBSCRIBE_LAG = 10, STAND_IN_MAX_BYTES = 256 * 1024;

export function createHub() {
  return { problems: [], connect: () => ({ out() {}, disconnect() {} }), counts: () => ({ total: 0, byEvent: {}, byDevice: {} }) };
}

export function pageCode(win) {
  const channel = () => { const ch = { on: () => ch, subscribe: () => ch, presenceState: () => ({}), send: async () => 'ok', track: async () => 'ok' }; return ch; };
  win.supabase = { createClient: () => ({ channel, removeChannel: async () => 'ok' }) };
}

export async function useStandIn() {}
