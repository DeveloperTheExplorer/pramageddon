// Serverless two-player transport.
//
// WebRTC needs a signaling exchange, but not a game server. The host creates
// an offer code, the guest turns it into an answer code, and the host pastes
// that answer back. After that the two browsers talk directly over a
// DataChannel. A public STUN server is used only to discover addresses.

const STUN = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const SIGNAL_PREFIX = 'PRAM1-';

function encodeSignal(type, sdp) {
  return `${SIGNAL_PREFIX}${btoa(JSON.stringify({ v: 1, t: type, sdp }))}`;
}

export function decodeSignal(raw) {
  if (!raw) throw new Error('No code supplied.');
  let text = String(raw).trim();
  const marker = text.indexOf('#pram-offer=');
  if (marker >= 0) text = decodeURIComponent(text.slice(marker + 12));
  if (text.includes('pram-offer=') && !text.startsWith(SIGNAL_PREFIX)) {
    const hash = text.split('pram-offer=')[1];
    if (hash) text = decodeURIComponent(hash.split('&')[0]);
  }
  if (!text.startsWith(SIGNAL_PREFIX)) throw new Error('That does not look like a Pramageddon invite code.');
  let decoded;
  try {
    decoded = JSON.parse(atob(text.slice(SIGNAL_PREFIX.length)));
  } catch (error) {
    throw new Error('That invite code is damaged. Copy it again.');
  }
  if (!decoded.sdp || !decoded.t) throw new Error('That invite code is incomplete.');
  return decoded;
}

export function inviteLinkFor(code) {
  const base = window.location.href.split('#')[0];
  return `${base}#pram-offer=${encodeURIComponent(code)}`;
}

export function offerFromLocation() {
  const match = window.location.hash.match(/pram-offer=([^&]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function waitForIce(pc, timeout = 4000) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    pc.addEventListener('icegatheringstatechange', check);
    window.setTimeout(finish, timeout);
  });
}

class CoopSession {
  constructor(role, pc, callbacks = {}) {
    this.role = role;
    this.pc = pc;
    this.channel = null;
    this.callbacks = callbacks;
    this.connected = false;
    this.closed = false;
    this.offerCode = '';
    this.answerCode = '';
    this.inviteLink = '';
    this.attachPeerEvents();
  }

  attachPeerEvents() {
    this.pc.addEventListener('connectionstatechange', () => {
      const state = this.pc.connectionState;
      if (state === 'failed' || state === 'closed') {
        this.setClosed(state === 'failed' ? 'Connection failed.' : 'Connection closed.');
      }
    });
  }

  attachChannel(channel) {
    this.channel = channel;
    channel.onopen = () => {
      this.connected = true;
      this.callbacks.onOpen?.();
    };
    channel.onmessage = (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch (error) {
        return;
      }
      this.callbacks.onMessage?.(message);
    };
    channel.onclose = () => this.setClosed('The other player disconnected.');
    channel.onerror = () => this.setClosed('The peer connection had a problem.');
  }

  setClosed(reason) {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    this.callbacks.onClose?.(reason);
  }

  send(message) {
    if (!this.channel || this.channel.readyState !== 'open') return false;
    try {
      this.channel.send(JSON.stringify(message));
      return true;
    } catch (error) {
      return false;
    }
  }

  async acceptAnswer(raw) {
    if (this.role !== 'host') throw new Error('Only the host accepts an answer.');
    const answer = decodeSignal(raw);
    if (answer.t !== 'answer') throw new Error('That is not an answer code.');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
  }

  close() {
    this.closed = true;
    try {
      this.channel?.close();
    } catch (error) {
      // Ignore a channel that is already closed.
    }
    try {
      this.pc.close();
    } catch (error) {
      // Ignore a peer that is already closed.
    }
  }
}

export async function createHostSession(callbacks = {}) {
  if (!window.RTCPeerConnection) throw new Error('This browser does not support WebRTC.');
  const pc = new RTCPeerConnection({ iceServers: STUN, iceCandidatePoolSize: 2 });
  const channel = pc.createDataChannel('pramageddon', { ordered: true });
  const session = new CoopSession('host', pc, callbacks);
  session.attachChannel(channel);
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitForIce(pc);
  session.offerCode = encodeSignal('offer', pc.localDescription.sdp);
  session.inviteLink = inviteLinkFor(session.offerCode);
  return session;
}

export async function createGuestSession(rawOffer, callbacks = {}) {
  if (!window.RTCPeerConnection) throw new Error('This browser does not support WebRTC.');
  const offer = decodeSignal(rawOffer);
  if (offer.t !== 'offer') throw new Error('That is not a host invite code.');
  const pc = new RTCPeerConnection({ iceServers: STUN, iceCandidatePoolSize: 2 });
  pc.ondatachannel = (event) => session.attachChannel(event.channel);
  const session = new CoopSession('guest', pc, callbacks);
  await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitForIce(pc);
  session.answerCode = encodeSignal('answer', pc.localDescription.sdp);
  return session;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    return false;
  }
}
