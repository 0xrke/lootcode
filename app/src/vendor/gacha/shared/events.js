// Tiny event bus. `bus` is the app-wide singleton used by the standalone game; createBus() makes an
// isolated one (each embedded machine instance owns its own).  on(name, fn) → unsubscribe;  emit(name, payload)
// Event names & payloads are listed in CONTRACT.md ("Events").
export function createBus() {
  const listeners = new Map();
  const bus = {
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name)?.delete(fn); },
    once(name, fn) { const off = bus.on(name, (p) => { off(); fn(p); }); return off; },
    emit(name, payload) {
      const set = listeners.get(name); if (set) for (const fn of [...set]) { try { fn(payload); } catch (e) { console.error(`[bus] ${name} listener failed`, e); } }
      const any = listeners.get('*'); if (any) for (const fn of [...any]) { try { fn({ name, payload }); } catch (e) { console.error(e); } }
    },
    clear() { listeners.clear(); },
  };
  return bus;
}
export const bus = createBus();
