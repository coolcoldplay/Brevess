'use strict';

const crypto = require('node:crypto');
const { BrevessMcpError, asError, publicError } = require('./errors.js');

const BRIDGE_PROTOCOL_VERSION = 1;
const DEFAULT_POLL_WAIT_MS = 20000;
const DEFAULT_TOOL_TIMEOUT_MS = 300000;
const DEFAULT_BRIDGE_STALE_MS = 70000;
const MAX_META_STRING = 240;
const connectionKey = bridge => bridge.id + '/' + bridge.extensionVersion + '/' + (bridge.instanceId || '');
const paperCall = name => name.startsWith('mechanism.') ||
  ['brevess.request_document_write_scope', 'brevess.revoke_document_write_scope'].includes(name);
function supportsPaperPlans(version) {
  if (!/^\d+(?:\.\d+){1,3}$/u.test(version)) return false;
  const parts = version.split('.').map(Number);
  for (const [i, min] of [1,0,3,61].entries()) {
    if ((parts[i] || 0) !== min) return (parts[i] || 0) > min;
  }
  return true;
}

function text(value, maximum = MAX_META_STRING) {
  return typeof value === 'string' ? value.slice(0, maximum) : '';
}

function tokenEqual(received, expected) {
  const left = Buffer.from(String(received || ''), 'utf8');
  const right = Buffer.from(String(expected || ''), 'utf8');
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function publicBridge(bridge) {
  if (!bridge) return null;
  return {
    id: bridge.id, instanceId: bridge.instanceId,
    name: bridge.name,
    extensionVersion: bridge.extensionVersion,
    protocolVersion: bridge.protocolVersion,
    platform: bridge.platform,
    lastSeenAt: bridge.lastSeenAt,
    connected: Date.now() - bridge.lastSeenAt <= bridge.staleAfterMs
  };
}

class BridgeHub {
  constructor(options = {}) {
    this.token = String(options.token || '');
    if (!this.token) throw new BrevessMcpError('MCP_TOKEN_REQUIRED', 'A local bridge token is required.');
    this.allowWrite = options.allowWrite === true;
    this.pollWaitMs = Number.isSafeInteger(options.pollWaitMs) ? options.pollWaitMs : DEFAULT_POLL_WAIT_MS;
    this.toolTimeoutMs = Number.isSafeInteger(options.toolTimeoutMs)
      ? options.toolTimeoutMs
      : DEFAULT_TOOL_TIMEOUT_MS;
    this.bridgeStaleMs = Number.isSafeInteger(options.bridgeStaleMs)
      ? options.bridgeStaleMs
      : DEFAULT_BRIDGE_STALE_MS;
    this.connectUrl = text(options.connectUrl, 2000);
    this.audit = typeof options.audit === 'function' ? options.audit : () => {};
    this.pinned = false;
    this.bridge = null;
    this.waiters = new Map();
    this.controlWaiters = new Map();
    this.paperBridge = null;
    this.queue = [];
    this.controlQueue = [];
    this.active = null;
    this.jobs = new Map();
    this.closed = false;
  }

  authorize(value) {
    if (!tokenEqual(value, this.token)) {
      throw new BrevessMcpError('BRIDGE_UNAUTHORIZED', 'The MCP bridge token is missing or invalid.', {
        field: 'authorization',
        correction: 'Open the one-time connect page printed by the MCP server.'
      }, { status: 401 });
    }
  }

  isBridgeOnline() {
    return !!this.bridge && Date.now() - this.bridge.lastSeenAt <= this.bridge.staleAfterMs;
  }

  requireBridge() {
    if (!this.isBridgeOnline()) {
      throw new BrevessMcpError(
        'BRIDGE_UNAVAILABLE',
        'The BREVESS Workbench MCP bridge is not connected.',
        {
          bridge: publicBridge(this.bridge),
          connectUrl: this.connectUrl || null,
          correction: 'Open BREVESS Settings, choose your Agent, then select Connect and test.'
        },
        {
          retryable: true,
          nextActions: this.connectUrl
            ? [{ action: 'open_url', url: this.connectUrl, reason: 'Pair the extension bridge.' }]
            : []
        }
      );
    }
  }

  status() {
    return {
      online: this.isBridgeOnline(),
      bridge: publicBridge(this.bridge),
      paperBridge: publicBridge(this.paperBridge),
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      scopes: this.allowWrite ? ['read', 'write'] : ['read'],
      queued: this.queue.length,
      activeRequestId: this.active?.id || null,
      tokenConfigured: true
    };
  }

  register(meta, control = false) {
    const protocolVersion = Number(meta?.protocolVersion);
    if (protocolVersion !== BRIDGE_PROTOCOL_VERSION) {
      throw new BrevessMcpError(
        'BRIDGE_VERSION_MISMATCH',
        `The extension bridge protocol is ${protocolVersion || 'missing'}; this MCP server requires ${BRIDGE_PROTOCOL_VERSION}.`,
        {
          expected: BRIDGE_PROTOCOL_VERSION,
          received: protocolVersion || null,
          field: 'protocolVersion'
        },
        { status: 409 }
      );
    }
    const id = text(meta.clientId, 160);
    if (!id || !/^[A-Za-z0-9._:-]{6,160}$/u.test(id)) {
      throw new BrevessMcpError('BRIDGE_CLIENT_INVALID', 'A stable bridge clientId is required.', {
        field: 'clientId'
      }, { status: 400 });
    }
    const client = {
      id, instanceId: text(meta.instanceId, 80),
      name: text(meta.name, 120) || 'BREVESS Workbench',
      extensionVersion: text(meta.extensionVersion, 80) || 'unknown',
      protocolVersion,
      platform: text(meta.platform, 80),
      lastSeenAt: Date.now(),
      staleAfterMs: this.bridgeStaleMs
    };
    // Pin workbench calls to one live document. A different poll is not a handover.
    if (!this.bridge || connectionKey(this.bridge) === connectionKey(client)) this.bridge = client;
    else if (!control && !this.isBridgeOnline() && !this.active && !this.queue.length) {
      // Reconnection requires a fresh status read before this session can dispatch again.
      this.bridge = client;
      this.pinned = false;
      this.needsStatus = true;
    }
    if (!control && supportsPaperPlans(client.extensionVersion)) this.paperBridge = client;
    return publicBridge(client);
  }

  // Each loaded extension validates the client identity in its own reply.
  // A second browser's control poll must never relabel a pending work poll.
  _wait(pool, bridge, control, signal) {
    if (signal?.aborted) return Promise.resolve({type:'closed'});
    const key = connectionKey(bridge);
    const previous = pool.get(key);
    if (previous) {
      clearTimeout(previous.timer);
      previous.resolve(control ? {type:'idle'} : {type:'reconnect',bridge:previous.bridge});
    }
    if (!previous && pool.size >= 16) throw new BrevessMcpError('BRIDGE_CLIENT_LIMIT', 'Too many simultaneous browser connections.');
    return new Promise(resolve=>{
      const waiter = {bridge,resolve:value=>{
        clearTimeout(waiter.timer);
        signal?.removeEventListener('abort',cancel);
        if (pool.get(key) === waiter) pool.delete(key);
        resolve(value);
      }};
      const cancel = ()=>waiter.resolve({type:'closed'});
      signal?.addEventListener('abort',cancel,{once:true});
      waiter.timer=setTimeout(()=>waiter.resolve(control ? {type:'idle'} : {type:'idle',bridge,waitMs:this.pollWaitMs}),this.pollWaitMs);
      pool.delete(key);
      pool.set(key,waiter);
      if (!control) this._drainWaiter();
    });
  }

  poll(meta, signal) {
    if (this.closed) {
      throw new BrevessMcpError('BRIDGE_CLOSED', 'The MCP bridge is shutting down.', undefined, {
        retryable: true,
        status: 503
      });
    }
    const bridge = this.register(meta);
    if (meta.hello === true) return Promise.resolve({type:'idle', bridge, waitMs:0});
    return this._wait(this.waiters, bridge, false, signal);
  }

  controlPoll(meta, signal) {
    if (this.closed || signal?.aborted) return Promise.resolve({type:'closed'});
    const bridge = this.register(meta, true);
    const key = connectionKey(bridge);
    const index = this.controlQueue.findIndex(row=>row.key===key);
    if (index >= 0) return Promise.resolve(this.controlQueue.splice(index,1)[0].control);
    return this._wait(this.controlWaiters, bridge, true, signal);
  }

  _sendNext(bridge) {
    const job = this.queue.shift();
    if (!job) return { type: 'idle', bridge: publicBridge(this.bridge) };
    job.sent = true;
    job.sentTo = connectionKey(bridge);
    job.sentAt = Date.now();
    this.active = job;
    return {
      type: 'call',
      requestId: job.id,
      mcpRequestId: job.mcpRequestId,
      name: job.name,
      args: job.args,
      hostOptions: job.hostOptions || {},
      timeoutMs: job.timeoutMs,
      bridge
    };
  }

  call(name, args, options = {}) {
    this.requireBridge();
    if (this.closed) {
      throw new BrevessMcpError('BRIDGE_CLOSED', 'The MCP bridge is shutting down.', undefined, {
        retryable: true
      });
    }
    if (!paperCall(name)) {
      if (this.needsStatus && name !== 'brevess.status')
        throw new BrevessMcpError('BRIDGE_INSTANCE_CHANGED','Re-read status and obtain fresh authorization before continuing.');
      if (!this.pinned) {
        // The paper queue is separate. Bind to the oldest waiting workbench at first use.
        const first = this.waiters.values().next().value?.bridge;
        if (first && !this.needsStatus && !this.bridge.instanceId && !first.instanceId)
          this.bridge = {...first,staleAfterMs:this.bridgeStaleMs};
        this.pinned = true;
      }
    }
    const timeoutMs = Number.isSafeInteger(options.timeoutMs) ? options.timeoutMs : this.toolTimeoutMs;
    const id = `job-${crypto.randomUUID()}`;
    return new Promise((resolve, reject) => {
      const job = {
        id,
        destination: connectionKey(this.bridge),
        mcpRequestId: text(options.mcpRequestId, 160),
        name: text(name, 160),
        args,
        hostOptions: options.hostOptions && typeof options.hostOptions === 'object'
          ? { ...options.hostOptions }
          : {},
        timeoutMs,
        resolve,
        reject,
        sent: false,
        sentAt: 0,
        timer: null
      };
      job.timer = setTimeout(() => {
        if (this.jobs.get(id) !== job) return;
        this.jobs.delete(id);
        this.controlQueue = this.controlQueue.filter(row=>row.control.targetRequestId!==id);
        if (this.active === job) this.active = null;
        else this.queue = this.queue.filter(row => row !== job);
        reject(new BrevessMcpError(
          job.sent ? 'BRIDGE_RESULT_UNKNOWN' : 'BRIDGE_QUEUE_TIMEOUT',
          job.sent
            ? 'The bridge received this operation but did not return a receipt. Do not retry blindly; read the current context first.'
            : 'The operation waited too long for the Workbench bridge.',
          { requestId: id, operation: job.name, sent: job.sent },
          {
            retryable: !job.sent,
            nextActions: job.sent
              ? [{ tool: 'workbench.read_context', reason: 'Verify whether the operation was persisted.' }]
              : []
          }
        ));
        this._drainWaiter();
      }, timeoutMs);
      job.timer.unref?.();
      this.jobs.set(id, job);
      this.queue.push(job);
      this._drainWaiter();
    });
  }

  _drainWaiter() {
    if (this.active || !this.queue.length || !this.waiters.size) return;
    const paper = this.paperBridge;
    const first = this.queue[0];
    const key = paperCall(first.name) && paper && Date.now()-paper.lastSeenAt <= paper.staleAfterMs
      ? connectionKey(paper) : first.destination;
    const waiter = this.waiters.get(key);
    if (!waiter) return;
    this.waiters.delete(key);
    clearTimeout(waiter.timer);
    try {
      waiter.resolve(this._sendNext(waiter.bridge));
    } catch (error) {
      waiter.reject(error);
    }
  }

  result(requestId, payload) {
    const job = this.active;
    if (!job || job.id !== requestId) {
      throw new BrevessMcpError(
        'BRIDGE_REQUEST_NOT_ACTIVE',
        'This bridge result does not match the active request; it was not applied.',
        { requestId: text(requestId, 160), activeRequestId: job?.id || null },
        { status: 409 }
      );
    }
    clearTimeout(job.timer);
    this.jobs.delete(job.id);
    this.controlQueue = this.controlQueue.filter(row=>row.control.targetRequestId!==job.id);
    this.active = null;
    if (this.bridge && connectionKey(this.bridge) === job.sentTo) this.bridge.lastSeenAt = Date.now();
    if (payload?.success === true) {
      if(job.name==='brevess.status')this.needsStatus=false;
      job.resolve(payload.result);
    } else {
      const error = payload?.error || {};
      job.reject(new BrevessMcpError(
        error.code || 'BRIDGE_OPERATION_FAILED',
        error.message || 'The Workbench operation failed.',
        error.details,
        {
          retryable: error.retryable === true,
          nextActions: error.nextActions
        }
      ));
    }
    this._drainWaiter();
    return { accepted: true, requestId: job.id };
  }

  cancel(mcpRequestId) {
    const target = [...this.jobs.values()].find(job => job.mcpRequestId === mcpRequestId);
    if (!target) return { cancelled: false, reason: 'not_found' };
    if (!target.sent) {
      this.queue = this.queue.filter(job => job !== target);
      this.jobs.delete(target.id);
      clearTimeout(target.timer);
      target.reject(new BrevessMcpError('CANCELLED', 'The queued operation was cancelled before execution.', {
        requestId: target.id
      }));
      return { cancelled: true, requestId: target.id, sent: false };
    }
    const control = {
      type: 'cancel',
      requestId: `control-${crypto.randomUUID()}`,
      targetRequestId: target.id,
      reason: 'client_cancelled'
    };
    const waiter = this.controlWaiters.get(target.sentTo);
    if (waiter) {
      this.controlWaiters.delete(target.sentTo);
      clearTimeout(waiter.timer);
      waiter.resolve(control);
    } else {
      this.controlQueue.push({key:target.sentTo,control});
    }
    return { cancelled: true, requestId: target.id, sent: true };
  }

  close(error) {
    this.closed = true;
    const failure = asError(error || new BrevessMcpError('BRIDGE_CLOSED', 'The MCP bridge closed.'));
    for (const pool of [this.waiters,this.controlWaiters]) {
      for (const waiter of pool.values()) {
        clearTimeout(waiter.timer);
        waiter.resolve({type:'closed'});
      }
      pool.clear();
    }
    this.controlQueue.length=0;
    for (const job of [...this.jobs.values()]) {
      clearTimeout(job.timer);
      job.reject(failure);
    }
    this.jobs.clear();
    this.queue.length = 0;
    this.active = null;
  }

  diagnostics() {
    return {
      ...this.status(),
      jobs: [...this.jobs.values()].map(job => ({
        requestId: job.id,
        name: job.name,
        sent: job.sent,
        sentAt: job.sentAt
      }))
    };
  }
}

module.exports = {
  BRIDGE_PROTOCOL_VERSION,
  BridgeHub,
  tokenEqual,
  publicError
};
