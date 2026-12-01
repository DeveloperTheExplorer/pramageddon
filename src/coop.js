// Serverless two-player transport.
//
// WebRTC needs a signaling exchange, but not a game server. The host creates
// an invite, the guest turns it into an answer, and the host pastes that answer
// back. After that the two browsers talk directly over a DataChannel. A public
// STUN server is used only to discover addresses.
//
// The session codes are compact binary descriptions of the parts of an SDP
// that a data-only peer connection actually needs: ICE credentials, fingerprint,
// setup role, and candidates. A normal code is ~150 characters instead of the
// ~1,450-character raw SDP blob.

const STUN = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const CODE_OFFER = 'P2O-';
const CODE_ANSWER = 'P2A-';
const LEGACY_PREFIX = 'PRAM1-';
const CANDIDATE_TYPES = ['host', 'srflx', 'prflx', 'relay'];
const SETUP_ROLES = ['actpass', 'active', 'passive'];

function utf8Bytes(text) {
  return new TextEncoder().encode(text);
}

function utf8Text(bytes) {
  return new TextDecoder().decode(bytes);
}

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  let value = text.replace(/-/g, '+').replace(/_/g, '/');
  while (value.length % 4) value += '=';
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function packAddress(address) {
  const ipv4 = address.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    return Uint8Array.from([0, ...ipv4.slice(1).map(Number)]);
  }
  const mdns = address.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.local$/i);
  if (mdns) {
    const hex = mdns[1].replace(/-/g, '');
    return Uint8Array.from([2, ...hex.match(/../g).map((pair) => parseInt(pair, 16))]);
  }
  const encoded = utf8Bytes(address);
  return Uint8Array.from([address.includes(':') ? 1 : 3, encoded.length, ...encoded]);
}

function unpackAddress(bytes, cursor) {
  const kind = bytes[cursor.index];
  cursor.index += 1;
  if (kind === 0) {
    const address = `${bytes[cursor.index]}.${bytes[cursor.index + 1]}.${bytes[cursor.index + 2]}.${bytes[cursor.index + 3]}`;
    cursor.index += 4;
    return address;
  }
  if (kind === 1 || kind === 3) {
    const length = bytes[cursor.index];
    cursor.index += 1;
    const address = utf8Text(bytes.subarray(cursor.index, cursor.index + length));
    cursor.index += length;
    return address;
  }
  if (kind === 2) {
    const hex = [...bytes.subarray(cursor.index, cursor.index + 16)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    cursor.index += 16;
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}.local`;
  }
  throw new Error('Bad candidate address.');
}

function packSdp(sdp) {
  const lines = sdp.replace(/\r/g, '').split('\n').filter(Boolean);
  const line = (prefix) => lines.find((entry) => entry.startsWith(prefix)) || '';
  const mLine = line('m=application ');
  const port = Number(mLine.split(' ')[1]) || 9;
  const ufrag = line('a=ice-ufrag:').slice('a=ice-ufrag:'.length);
  const pwd = line('a=ice-pwd:').slice('a=ice-pwd:'.length);
  const setup = line('a=setup:').slice('a=setup:'.length);
  const fingerprint = line('a=fingerprint:');
  const fingerprintMatch = fingerprint.match(/^a=fingerprint:sha-256 ([0-9a-f:]+)$/i);
  if (!ufrag || !pwd || !fingerprintMatch || !SETUP_ROLES.includes(setup)) return null;
  const fingerprintBytes = fingerprintMatch[1].replace(/:/g, '').match(/../g).map((pair) => parseInt(pair, 16));
  if (fingerprintBytes.length !== 32) return null;
  const candidates = [];
  for (const entry of lines.filter((candidate) => candidate.startsWith('a=candidate:'))) {
    const match = entry.match(/^a=candidate:\S+ (\d+) (udp|tcp) (\d+) (\S+) (\d+) typ (host|srflx|prflx|relay)(?: |$)/i);
    if (!match || match[1] !== '1' || match[2].toLowerCase() !== 'udp') return null;
    const address = packAddress(match[4]);
    const type = CANDIDATE_TYPES.indexOf(match[6].toLowerCase());
    if (type < 0) return null;
    candidates.push({ type, priority: Number(match[3]), address, port: Number(match[5]) });
  }
  if (!candidates.length || candidates.length > 255 || ufrag.length > 255 || pwd.length > 255) return null;
  // Two good candidates are enough for a data channel: one local/LAN path and
  // one public path. Keeping every interface made the code needlessly huge.
  const lan = candidates.find((candidate) => candidate.type === 0 && candidate.address[0] === 2)
    || candidates.find((candidate) => candidate.type === 0)
    || null;
  const wan = candidates.find((candidate) => candidate.type === 1 && candidate.address[0] === 0)
    || candidates.find((candidate) => candidate.type === 1)
    || null;
  const selected = [lan, wan].filter(Boolean);
  if (!selected.length) selected.push(candidates[0]);
  const bytes = [];
  const push16 = (value) => bytes.push((value >> 8) & 255, value & 255);
  const push32 = (value) => bytes.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
  bytes.push(1); // compact codec version
  push16(port);
  bytes.push(selected.length);
  bytes.push(SETUP_ROLES.indexOf(setup));
  bytes.push(ufrag.length, ...utf8Bytes(ufrag));
  bytes.push(pwd.length, ...utf8Bytes(pwd));
  bytes.push(...fingerprintBytes);
  for (const candidate of selected) {
    bytes.push(candidate.type);
    push32(candidate.priority);
    bytes.push(...candidate.address);
    push16(candidate.port);
  }
  return Uint8Array.from(bytes);
}

function unpackSdp(bytes) {
  const cursor = { index: 0 };
  if (bytes[cursor.index] !== 1) throw new Error('Unknown session code version.');
  cursor.index += 1;
  const port = (bytes[cursor.index] << 8) | bytes[cursor.index + 1];
  cursor.index += 2;
  const count = bytes[cursor.index];
  cursor.index += 1;
  const setup = SETUP_ROLES[bytes[cursor.index]];
  cursor.index += 1;
  if (!setup) throw new Error('Bad setup role.');
  const ufragLength = bytes[cursor.index];
  cursor.index += 1;
  const ufrag = utf8Text(bytes.subarray(cursor.index, cursor.index + ufragLength));
  cursor.index += ufragLength;
  const pwdLength = bytes[cursor.index];
  cursor.index += 1;
  const pwd = utf8Text(bytes.subarray(cursor.index, cursor.index + pwdLength));
  cursor.index += pwdLength;
  const fingerprint = [...bytes.subarray(cursor.index, cursor.index + 32)]
    .map((byte) => byte.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
  cursor.index += 32;
  const candidates = [];
  for (let i = 0; i < count; i += 1) {
    const type = CANDIDATE_TYPES[bytes[cursor.index]];
    cursor.index += 1;
    const priority = ((bytes[cursor.index] << 24) >>> 0) + (bytes[cursor.index + 1] << 16) + (bytes[cursor.index + 2] << 8) + bytes[cursor.index + 3];
    cursor.index += 4;
    const address = unpackAddress(bytes, cursor);
    const candidatePort = (bytes[cursor.index] << 8) | bytes[cursor.index + 1];
    cursor.index += 2;
    candidates.push(`a=candidate:${i + 1} 1 udp ${priority} ${address} ${candidatePort} typ ${type}`);
  }
  const lines = [
    'v=0',
    'o=- 0 0 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=extmap-allow-mixed',
    'a=msid-semantic: WMS',
    `m=application ${port} UDP/DTLS/SCTP webrtc-datachannel`,
    'c=IN IP4 0.0.0.0',
    ...candidates,
    `a=ice-ufrag:${ufrag}`,
    `a=ice-pwd:${pwd}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${fingerprint}`,
    `a=setup:${setup}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

function legacyEncode(type, sdp) {
  return `${LEGACY_PREFIX}${btoa(JSON.stringify({ v: 1, t: type, sdp }))}`;
}

function encodeSignal(type, sdp) {
  const packed = packSdp(sdp);
  if (packed) return `${type === 'offer' ? CODE_OFFER : CODE_ANSWER}${toBase64Url(packed)}`;
  return legacyEncode(type, sdp);
}

function extractCode(raw) {
  let text = String(raw || '').trim();
  const hash = text.match(/[#&](?:pram-offer|p)=([^&]+)/);
  if (hash) text = decodeURIComponent(hash[1]);
  return text;
}

export function decodeSignal(raw) {
  const text = extractCode(raw);
  if (!text) throw new Error('No code supplied.');
  if (text.startsWith(CODE_OFFER) || text.startsWith(CODE_ANSWER)) {
    const isOffer = text.startsWith(CODE_OFFER);
    try {
      const bytes = fromBase64Url(text.slice(4));
      return { v: 2, t: isOffer ? 'offer' : 'answer', sdp: unpackSdp(bytes) };
    } catch (error) {
      throw new Error('That session code is damaged. Copy it again.');
    }
  }
  if (text.startsWith(LEGACY_PREFIX)) {
    try {
      const decoded = JSON.parse(atob(text.slice(LEGACY_PREFIX.length)));
      if (decoded.sdp && decoded.t) return decoded;
    } catch (error) {
      // Fall through to the shared error below.
    }
  }
  throw new Error('That does not look like a Pramageddon session code.');
}

export function inviteLinkFor(code) {
  const base = window.location.href.split('#')[0];
  return `${base}#p=${encodeURIComponent(code)}`;
}

export function offerFromLocation() {
  const match = window.location.hash.match(/[#&](?:pram-offer|p)=([^&]+)/);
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
    this.answerAccepted = false;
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
    if (this.answerAccepted || this.pc.signalingState === 'stable') {
      throw new Error('That answer has already been used. Make a new invite and ask the guest to join again.');
    }
    if (this.pc.signalingState !== 'have-local-offer') {
      throw new Error('This invite is no longer open. Make a new invite.');
    }
    const answer = decodeSignal(raw);
    if (answer.t !== 'answer') throw new Error('That is not an answer code.');
    await this.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    this.answerAccepted = true;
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
