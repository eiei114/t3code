const BRIDGE_CHANNEL = 't3-takt-web-ui';

let requestCounter = 0;
const pendingRequests = new Map();

function ensureParentWindow() {
  if (typeof window === 'undefined' || window.parent === window) {
    throw new Error('TAKT Web UI ブリッジは T3 Code の /takt 画面内でのみ動作します。');
  }
  return window.parent;
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  const data = event.data;
  if (data === null || typeof data !== 'object' || data.channel !== BRIDGE_CHANNEL) return;
  if (data.kind !== 'response') return;
  const pending = pendingRequests.get(data.id);
  if (pending === undefined) return;
  pendingRequests.delete(data.id);
  if (data.ok === true) {
    pending.resolve(data.result);
  } else {
    const err = new Error(typeof data.error === 'string' ? data.error : 'Bridge request failed');
    if (typeof data.status === 'number') err.status = data.status;
    pending.reject(err);
  }
});

function callParent(method, params, signal) {
  const parent = ensureParentWindow();
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  const id = `req-${++requestCounter}`;
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      pendingRequests.delete(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    if (signal !== undefined) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    pendingRequests.set(id, {
      resolve: (value) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      },
      reject: (error) => {
        signal?.removeEventListener('abort', onAbort);
        reject(error);
      },
    });
    parent.postMessage({ channel: BRIDGE_CHANNEL, kind: 'request', id, method, params }, '*');
  });
}

export function getSession() {
  return callParent('getSession', {});
}

export function getTasks() {
  return callParent('getTasks', {});
}

export function getProjects() {
  return callParent('getProjects', {});
}

export function getWorkflows(projectId) {
  return callParent('getWorkflows', { projectId });
}

export function getRun(projectId, slug) {
  return callParent('getRun', { projectId, slug });
}

export function getRunOccurrenceArtifacts(projectId, slug, occurrenceId, signal) {
  return callParent('getRunOccurrenceArtifacts', { projectId, slug, occurrenceId }, signal);
}

export function browseDirectories(path) {
  return callParent('browseDirectories', { path });
}

export function pickNativeDirectory() {
  return callParent('pickNativeDirectory', {});
}

export function registerProject(projectDirectory) {
  return callParent('registerProject', { projectDirectory });
}

export function startTask(request) {
  return callParent('startTask', { request });
}

export function requeueTask(projectId, taskId) {
  return callParent('requeueTask', { projectId, taskId });
}

export function runTaskAction(projectId, taskId, action, input, conversationId, taskActionOptionId) {
  return callParent('runTaskAction', {
    projectId,
    taskId,
    action,
    input,
    conversationId,
    taskActionOptionId,
  });
}

export function createChatSession(request) {
  return callParent('createChatSession', { request });
}

export function reconfigureChatSession(sessionId, request) {
  return callParent('reconfigureChatSession', { sessionId, request });
}

export function restartChatSession(sessionId) {
  return callParent('restartChatSession', { sessionId });
}

export function continueTaskAction(sessionId) {
  return callParent('continueTaskAction', { sessionId });
}

export function cancelTaskAction(sessionId) {
  return callParent('cancelTaskAction', { sessionId });
}

export async function sendChatMessage(sessionId, text, onThinking, taskActionOptionId) {
  if (typeof onThinking === 'function') {
    onThinking('T3 Code ブリッジで依頼を整形中...');
  }
  return callParent('sendChatMessage', { sessionId, text, taskActionOptionId });
}
