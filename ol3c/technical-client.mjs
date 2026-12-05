import { createVerifiedRest, TechnicalSessionError } from './verified-rest.mjs';

// Reuse this application's existing Technical Auth client and storage namespace.
// Only the data transport changes; existing sign-in callbacks stay on this origin.
export function createLegacyAccess({ client, publicKey, resources, namespace,
  onInvalidate = () => {}, storage = globalThis.localStorage, fetchImpl = globalThis.fetch }) {
  let generation = 0;
  const volatile = new Map();
  const prefix = `ol3c-${namespace}-intent:`;
  function invalidate(reason) {
    generation++;
    onInvalidate(reason);
  }
  const api = createVerifiedRest({ projectRef: 'ulgrfumbwjovbjzjiems', publishableKey: publicKey,
    createClient: () => client, resources, fetchImpl, onInvalidate: invalidate });
  const fail = code => { throw new TechnicalSessionError(code); };
  async function run(expectedOwner, action) {
    const started = generation;
    let lease;
    try {
      lease = await api.begin();
      if (expectedOwner && lease.uid !== expectedOwner) fail('TECHNICAL_SESSION_CHANGED');
      const session = await client.auth.getSession();
      await api.assert(lease);
      const scope = Object.freeze({ uid: lease.uid,
        request: (table, options) => api.request(lease, table, options),
        assert: () => api.assert(lease) });
      const value = await action(scope);
      await api.assert(lease);
      return Object.freeze({ value, uid: lease.uid, user: session.data.session.user,
        current: () => generation === started });
    } catch (error) {
      // A denial may arrive without an Auth event. Do not let an older failed
      // operation clear a newer account's independently verified presentation.
      if (generation === started && /^TECHNICAL_(?:SIGN_IN_REQUIRED|SESSION_|VERIFICATION_FAILED|REQUEST_REJECTED|READ_UNAVAILABLE|WRITE_UNCONFIRMED)/.test(error.code || ''))
        invalidate({ reason: error.code, status: error.status ?? null });
      throw error;
    } finally { if (lease) api.release(lease); }
  }
  function inspectPending(owner) {
    const result = [];
    let unreadable = false;
    // Validate only the original owner's intent/receipt pairs. Unknown or
    // malformed namespace keys are not adopted, repaired or deleted.
    const ownerPrefix = prefix + owner + ':';
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key?.startsWith(ownerPrefix) || key.endsWith(':ack')) continue;
        try {
          const item = JSON.parse(storage.getItem(key));
          if (item?.version !== 1 || item.owner !== owner ||
              typeof item.id !== 'string' || !item.id || key !== ownerPrefix + item.id ||
              typeof item.operation?.target !== 'string' || !item.operation.target ||
              typeof item.operation.table !== 'string' || !item.operation.table ||
              item.operation.method !== 'POST') throw new Error('Invalid retained intent');
          const rawAck = storage.getItem(key + ':ack');
          if (rawAck !== null) {
            const ack = JSON.parse(rawAck);
            if (ack?.id !== item.id || ack.owner !== owner ||
                typeof ack.acknowledgedAt !== 'string' || !ack.acknowledgedAt)
              throw new Error('Invalid acknowledgement');
            continue;
          }
          result.push(item);
        } catch {
          // Do not turn unreadable evidence into permission to send a new write.
          unreadable = true;
        }
      }
    } catch { unreadable = true; }
    const found = new Set(result.map(item => item.id));
    for (const item of volatile.values())
      if (item.owner === owner && !found.has(item.id)) result.push(item);
    return { result, unreadable };
  }
  function pending(owner) { return inspectPending(owner).result; }
  async function mutate(owner, operation, acknowledge) {
    if (!owner) fail('TECHNICAL_SIGN_IN_REQUIRED');
    const retained = inspectPending(owner);
    const existing = retained.result.some(item => item.operation.target === operation.target);
    const id = crypto.randomUUID(), key = `${prefix}${owner}:${id}`;
    const intent = { version: 1, id, owner, createdAt: new Date().toISOString(), operation };
    // Unique immutable intent keys retain different tabs' changes, even to the
    // same target. Never replace a pending operation or infer a different owner.
    volatile.set(id, intent);
    try { storage.setItem(key, JSON.stringify(intent)); }
    catch { fail('TECHNICAL_LOCAL_RETENTION_FAILED'); }
    if (existing || retained.unreadable) fail('TECHNICAL_RECONCILE_REQUIRED');
    const result = await run(owner, async scope => {
      const response = await scope.request(operation.table, {
        method: operation.method, query: operation.query || '', body: operation.body,
        prefer: operation.prefer || 'return=representation'
      });
      if (!acknowledge(response.data)) fail('TECHNICAL_WRITE_UNCONFIRMED');
      await scope.assert();
      return response.data;
    });
    if (!result.current()) fail('TECHNICAL_SESSION_CHANGED');
    // A receipt addresses only this immutable intent, never its siblings.
    try { storage.setItem(`${key}:ack`, JSON.stringify({ id, owner, acknowledgedAt: new Date().toISOString() })); }
    catch { fail('TECHNICAL_WRITE_UNCONFIRMED'); }
    volatile.delete(id);
    return result;
  }
  return Object.freeze({ run, mutate, pending, invalidate, close: () => api.close() });
}
