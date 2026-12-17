const BRIDGE_CHANNEL = 't3-takt-web-ui';

let subCounter = 0;
const subscriptions = new Map();

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  const data = event.data;
  if (data === null || typeof data !== 'object' || data.channel !== BRIDGE_CHANNEL) return;
  if (data.kind !== 'stream') return;
  const handlers = subscriptions.get(data.subId);
  if (handlers === undefined) return;
  if (data.event === 'connection') {
    handlers.onConnectionChange(data.state);
  } else if (data.event === 'snapshot') {
    handlers.onSnapshot(data.payload);
  } else if (data.event === 'error') {
    handlers.onError(new Error(typeof data.error === 'string' ? data.error : 'Stream error'));
  }
});

function subscribe(topic, params, handlers) {
  if (typeof window === 'undefined' || window.parent === window) {
    return () => {};
  }
  const subId = `sub-${++subCounter}`;
  subscriptions.set(subId, handlers);
  window.parent.postMessage(
    { channel: BRIDGE_CHANNEL, kind: 'subscribe', subId, topic, params },
    '*',
  );
  return () => {
    subscriptions.delete(subId);
    window.parent.postMessage(
      { channel: BRIDGE_CHANNEL, kind: 'unsubscribe', subId },
      '*',
    );
  };
}

export function subscribeTasks(handlers) {
  return subscribe('tasks', {}, handlers);
}

export function subscribeRun(projectId, slug, handlers) {
  return subscribe('run', { projectId, slug }, handlers);
}
