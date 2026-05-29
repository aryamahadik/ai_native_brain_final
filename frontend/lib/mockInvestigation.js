// Placeholder data still used by the UI shell.
// - Conversations: the sidebar thread list (real thread persistence comes later).
// - Token budget: the ContextMeter gauge (real per-thread budget comes from the backend later).
// The live chat itself is driven by the real backend via lib/chatStream.js.

export const MOCK_CONVERSATIONS = (() => {
  const now = Date.now();
  const day = 86400000;
  return [
    { id: 'c1', title: 'Atmosphor introduction', createdAt: now - 1000 * 60 * 5 },
    { id: 'c2', title: 'Warehouse packaging investigation', createdAt: now - 1000 * 60 * 40 },
    { id: 'c3', title: 'Inventory issues investigation', createdAt: now - 1000 * 60 * 90 },
    { id: 'c4', title: 'Order delays investigation', createdAt: now - 1000 * 60 * 180 },
    { id: 'c5', title: 'Order delays investigation', createdAt: now - day * 2 },
    { id: 'c6', title: 'Checkout drop investigation', createdAt: now - day * 9 },
  ];
})();

export const MOCK_TOKEN_BUDGET = {
  used: 3300,
  window: 128000,
  source: 'estimated',
  autocompact_buffer: 0,
  breakdown: {
    system: 1400,
    thread_messages: 1500,
    thread_context: 200,
    tool_results: 100,
    output_reserved: 100,
    autocompact_buffer: 0,
  },
};
