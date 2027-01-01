import * as THREE from 'three';

// VR Admin Watch: a wrist-mounted canvas panel with three tabs.
//   ADMIN: kick / mute / ban players and reset the room (host only).
//   SOUNDS: troll soundboard synthesized with Web Audio, plus user MP4 clips.
//           MP4 audio is routed through a hidden <video> element into the same Web Audio master bus.
//   OWNER: local cheats (Poke bot, long arms, cosmetics, badge, fly, speed, godmode, stalker, ESP). Host only.
// Admin actions update local room state and call onAdminAction so networking can
// replicate them later. There is no server yet, so they only affect local state.

const W = 512;
const H = 512;
const COLORS = {
  bg: '#120c0c',
  panel: '#2a1f1f',
  accent: '#8a1c1c',
  text: '#f2e6d8',
  dim: '#7a6a60',
  danger: '#b3261e',
  ok: '#3c7a3c',
};

const CLIP_STORE_KEY = 'aperot.mp4clips';
const CLIPS_PER_PAGE = 3;
const MAX_CLIPS = 12;

// Shared owner cheat state. main.js and the companion/cosmetic modules read these every frame.
export const ownerState = {
  fly: false,
  speedSteps: [1, 2.5, 5],
  speedIndex: 0,
  speed: 1,
  godMode: false,
  freezeStalker: false,
  esp: false,
  resetStalkerRequested: false,
  pokeBot: false,
  longArms: false,
  longArmSteps: [1.5, 2, 3],
  longArmIndex: 0,
  longArmMultiplier: 1.5,
  cosmeticSteps: ['OFF', 'TIARA', 'BOW', 'NAILS'],
  cosmeticIndex: 0,
  badge: true,
};

let audioCtx = null;
function getAudio() {
  if (!audioCtx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
    audioCtx.master = audioCtx.createGain();
    audioCtx.master.gain.value = 0.6;
    audioCtx.master.connect(audioCtx.destination);
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function env(gain, t, peak, attack, release, end) {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + end - release);
  gain.gain.setValueAtTime(0.0001, t + end);
}

// Each sound schedules its own nodes on the master bus.
const SOUNDS = {
  vineBoom(ctx) {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 1.1);
    lp.type = 'lowpass';
    lp.frequency.value = 400;
    env(g, t, 1.0, 0.01, 0.5, 1.4);
    osc.connect(lp).connect(g).connect(ctx.master);
    osc.start(t);
    osc.stop(t + 1.5);
  },
  lollipopGhost(ctx) {
    const notes = [659, 784, 988, 784, 659, 523, 659, 784, 1047];
    const step = 0.22;
    notes.forEach((f, i) => {
      const t = ctx.currentTime + i * step;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = f;
      env(g, t, 0.35, 0.01, 0.12, step * 0.95);
      osc.connect(g).connect(ctx.master);
      osc.start(t);
      osc.stop(t + step);
    });
  },
  alert(ctx) {
    const t0 = ctx.currentTime;
    for (let i = 0; i < 6; i++) {
      const t = t0 + i * 0.16;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = i % 2 ? 660 : 880;
      g.gain.setValueAtTime(0.15, t);
      g.gain.setValueAtTime(0.0001, t + 0.14);
      osc.connect(g).connect(ctx.master);
      osc.start(t);
      osc.stop(t + 0.15);
    }
  },
  ghostWail(ctx) {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, t);
    osc.frequency.exponentialRampToValueAtTime(190, t + 2.2);
    lfo.frequency.value = 6;
    lfoGain.gain.value = 18;
    lfo.connect(lfoGain).connect(osc.frequency);
    env(g, t, 0.3, 0.2, 0.8, 2.4);
    osc.connect(g).connect(ctx.master);
    osc.start(t);
    lfo.start(t);
    osc.stop(t + 2.5);
    lfo.stop(t + 2.5);
  },
  airHorn(ctx) {
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.12, t);
    g.gain.setValueAtTime(0.12, t + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    g.connect(ctx.master);
    [440, 554, 659].forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      osc.connect(g);
      osc.start(t);
      osc.stop(t + 1.5);
    });
  },
  sadTrombone(ctx) {
    const notes = [392, 370, 349, 330];
    const durs = [0.45, 0.45, 0.45, 1.2];
    let t = ctx.currentTime;
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      if (i === 3) osc.frequency.linearRampToValueAtTime(f * 0.92, t + durs[i]);
      env(g, t, 0.18, 0.03, 0.15, durs[i]);
      osc.connect(g).connect(ctx.master);
      osc.start(t);
      osc.stop(t + durs[i]);
      t += durs[i];
    });
  },
};

const SOUND_LIST = [
  { key: 'vineBoom', label: 'VINE BOOM' },
  { key: 'lollipopGhost', label: 'LOLLIPOP' },
  { key: 'alert', label: 'ALERT' },
  { key: 'ghostWail', label: 'GHOST WAIL' },
  { key: 'airHorn', label: 'AIR HORN' },
  { key: 'sadTrombone', label: 'SAD TROMBONE' },
];

function labelFromUrl(url) {
  try {
    const last = new URL(url).pathname.split('/').pop();
    return (decodeURIComponent(last) || 'MP4 CLIP').toUpperCase().slice(0, 14);
  } catch (e) {
    return 'MP4 CLIP';
  }
}

function loadSavedClips() {
  try {
    const list = JSON.parse(window.localStorage.getItem(CLIP_STORE_KEY) || '[]');
    return Array.isArray(list) ? list.filter((c) => c && typeof c.url === 'string').map((c) => ({ label: c.label, url: c.url, local: false, el: null, node: null })) : [];
  } catch (e) {
    return [];
  }
}

export class AdminWatch {
  // options: { renderer, controllers, room, localId, onAdminAction(action, playerId) }
  constructor({ renderer, controllers, room, localId, onAdminAction }) {
    this.room = room;
    this.localId = localId;
    this.onAdminAction = onAdminAction || (() => {});
    this.tab = 'admin';
    this.status = '';
    this.buttons = [];
    this.dirty = true;
    this.raycaster = new THREE.Raycaster();

    // MP4 clips: { label, url, local, el, node }. Remote URLs persist; local file picks last for this session.
    this.clips = loadSavedClips();
    this.clipPage = 0;

    room.bans = room.bans || new Set();
    room.muted = room.muted || new Set();
    room.players = room.players || [];

    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx2d = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.22),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true })
    );
    this.mesh.position.set(0, 0.06, -0.03);
    this.mesh.rotation.x = -Math.PI / 3;

    // Attach the watch to the left hand when it connects; fall back to the first controller.
    controllers.forEach((c, i) => {
      c.addEventListener('connected', (e) => {
        if (!this.mesh.parent && (e.data.handedness === 'left' || (i === 0 && !this.mesh.parent))) {
          c.add(this.mesh);
        }
      });
      c.addEventListener('selectstart', () => this.onSelect(c));
    });
    this.renderer = renderer;
  }

  get isHost() {
    return this.room.hostId === this.localId;
  }

  onSelect(controller) {
    if (!this.mesh.parent) return;
    this.raycaster.setFromXRController(controller);
    const hit = this.raycaster.intersectObject(this.mesh, false)[0];
    if (!hit || !hit.uv) return;
    const x = hit.uv.x * W;
    const y = (1 - hit.uv.y) * H;
    const btn = this.buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (!btn) return;
    if (btn.action) btn.action(btn.data);
    this.dirty = true;
  }

  setTab(tab) {
    this.tab = tab;
    this.status = '';
  }

  kick(id) {
    if (!this.isHost) return this.deny();
    this.room.players = this.room.players.filter((p) => p.id !== id);
    this.onAdminAction('kick', id);
    this.status = 'Kicked ' + id;
  }

  toggleMute(id) {
    if (!this.isHost) return this.deny();
    if (this.room.muted.has(id)) this.room.muted.delete(id);
    else this.room.muted.add(id);
    const muted = this.room.muted.has(id);
    this.onAdminAction(muted ? 'mute' : 'unmute', id);
    this.status = (muted ? 'Muted ' : 'Unmuted ') + id;
  }

  ban(id) {
    if (!this.isHost) return this.deny();
    this.room.bans.add(id);
    this.room.players = this.room.players.filter((p) => p.id !== id);
    this.onAdminAction('ban', id);
    this.status = 'Banned ' + id;
  }

  reset() {
    if (!this.isHost) return this.deny();
    this.room.muted.clear();
    this.onAdminAction('reset', null);
    this.status = 'Room reset';
  }

  deny() {
    this.status = 'Host only';
  }

  // Owner cheats (local only).
  toggleFly() {
    if (!this.isHost) return this.deny();
    ownerState.fly = !ownerState.fly;
    this.status = 'Fly ' + (ownerState.fly ? 'on' : 'off');
  }

  cycleSpeed() {
    if (!this.isHost) return this.deny();
    ownerState.speedIndex = (ownerState.speedIndex + 1) % ownerState.speedSteps.length;
    ownerState.speed = ownerState.speedSteps[ownerState.speedIndex];
    this.status = 'Speed ' + ownerState.speed + 'x';
  }

  toggleGodMode() {
    if (!this.isHost) return this.deny();
    ownerState.godMode = !ownerState.godMode;
    this.status = 'Godmode ' + (ownerState.godMode ? 'on' : 'off');
  }

  toggleStalkerFreeze() {
    if (!this.isHost) return this.deny();
    ownerState.freezeStalker = !ownerState.freezeStalker;
    this.status = 'Stalker ' + (ownerState.freezeStalker ? 'frozen' : 'active');
  }

  resetStalker() {
    if (!this.isHost) return this.deny();
    ownerState.resetStalkerRequested = true;
    this.status = 'Stalker reset';
  }

  toggleEsp() {
    if (!this.isHost) return this.deny();
    ownerState.esp = !ownerState.esp;
    this.status = 'ESP ' + (ownerState.esp ? 'on' : 'off');
  }

  togglePokeBot() {
    if (!this.isHost) return this.deny();
    ownerState.pokeBot = !ownerState.pokeBot;
    this.status = 'Poke bot ' + (ownerState.pokeBot ? 'summoned' : 'dismissed');
  }

  toggleLongArms() {
    if (!this.isHost) return this.deny();
    ownerState.longArms = !ownerState.longArms;
    this.status = 'Long arms ' + (ownerState.longArms ? 'on' : 'off');
  }

  cycleArmLength() {
    if (!this.isHost) return this.deny();
    ownerState.longArmIndex = (ownerState.longArmIndex + 1) % ownerState.longArmSteps.length;
    ownerState.longArmMultiplier = ownerState.longArmSteps[ownerState.longArmIndex];
    ownerState.longArms = true;
    this.status = 'Arm length ' + ownerState.longArmMultiplier + 'x';
  }

  cycleCosmetic() {
    if (!this.isHost) return this.deny();
    ownerState.cosmeticIndex = (ownerState.cosmeticIndex + 1) % ownerState.cosmeticSteps.length;
    this.status = 'Cosmetic ' + ownerState.cosmeticSteps[ownerState.cosmeticIndex];
  }

  toggleBadge() {
    if (!this.isHost) return this.deny();
    ownerState.badge = !ownerState.badge;
    this.status = 'Badge ' + (ownerState.badge ? 'on' : 'off');
  }

  play(key) {
    const ctx = getAudio();
    if (!ctx) {
      this.status = 'Audio unavailable';
      return;
    }
    SOUNDS[key](ctx);
    this.status = 'Playing ' + key;
  }

  // MP4 clips: add by URL (prompt) or by local file pick (desktop browsers).
  addClip() {
    if (this.clips.length >= MAX_CLIPS) {
      this.status = 'Clip limit reached (' + MAX_CLIPS + ')';
      return;
    }
    const entry = window.prompt('Paste an MP4 URL (leave empty to pick a file)', '');
    if (entry === null) return; // cancelled
    const url = entry.trim();
    if (url) {
      if (!/^https?:\/\//i.test(url) && !url.startsWith('blob:')) {
        this.status = 'Use an http(s) MP4 URL';
        return;
      }
      this.registerClip(url, labelFromUrl(url), false);
      return;
    }
    this.pickFile();
  }

  pickFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/mp4,.mp4';
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const objectUrl = URL.createObjectURL(file);
      this.registerClip(objectUrl, file.name.toUpperCase().slice(0, 14), true);
      this.dirty = true;
    };
    input.click();
  }

  registerClip(url, label, local) {
    this.clips.push({ label, url, local, el: null, node: null });
    this.clipPage = Math.floor((this.clips.length - 1) / CLIPS_PER_PAGE);
    this.saveClips();
    this.status = 'Added ' + label;
    this.dirty = true;
  }

  saveClips() {
    try {
      const remote = this.clips.filter((c) => !c.local).map((c) => ({ label: c.label, url: c.url }));
      window.localStorage.setItem(CLIP_STORE_KEY, JSON.stringify(remote));
    } catch (e) {
      // Storage unavailable: clips still work for this session.
    }
  }

  // Routes the clip's audio through a hidden video element into the shared Web Audio master.
  playClip(clip) {
    const ctx = getAudio();
    if (!ctx) {
      this.status = 'Audio unavailable';
      return;
    }
    if (clip.el && !clip.el.paused) {
      clip.el.pause();
      this.status = 'Stopped ' + clip.label;
      return;
    }
    this.stopClips();
    if (!clip.el) {
      const el = document.createElement('video');
      el.playsInline = true;
      el.preload = 'auto';
      if (!clip.local) el.crossOrigin = 'anonymous';
      el.src = clip.url;
      el.onended = () => {
        this.dirty = true;
      };
      el.onerror = () => {
        this.status = 'Clip failed to load';
        this.dirty = true;
      };
      try {
        clip.node = ctx.createMediaElementSource(el);
        clip.node.connect(ctx.master);
      } catch (e) {
        this.status = 'Clip audio routing failed';
        return;
      }
      clip.el = el;
    }
    clip.el.currentTime = 0;
    const p = clip.el.play();
    if (p && p.catch) {
      p.catch(() => {
        this.status = 'Clip blocked or unavailable';
        this.dirty = true;
      });
    }
    this.status = 'Playing ' + clip.label;
  }

  stopClips() {
    this.clips.forEach((c) => {
      if (c.el && !c.el.paused) c.el.pause();
    });
  }

  removeClip(clip) {
    this.stopClips();
    if (clip.node) clip.node.disconnect();
    if (clip.el) clip.el.removeAttribute('src');
    if (clip.local && clip.url.startsWith('blob:')) URL.revokeObjectURL(clip.url);
    this.clips = this.clips.filter((c) => c !== clip);
    const pages = Math.max(1, Math.ceil(this.clips.length / CLIPS_PER_PAGE));
    this.clipPage = Math.min(this.clipPage, pages - 1);
    this.saveClips();
    this.status = 'Removed ' + clip.label;
  }

  nextClipPage() {
    const pages = Math.max(1, Math.ceil(this.clips.length / CLIPS_PER_PAGE));
    this.clipPage = (this.clipPage + 1) % pages;
  }

  rect(x, y, w, h, label, color, action, data, size = 22) {
    const c = this.ctx2d;
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
    c.fillStyle = COLORS.text;
    c.font = `bold ${size}px monospace`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, x + w / 2, y + h / 2);
    if (action) this.buttons.push({ x, y, w, h, action, data });
  }

  draw() {
    const c = this.ctx2d;
    this.buttons = [];
    c.fillStyle = COLORS.bg;
    c.fillRect(0, 0, W, H);

    // Tabs
    const tabW = W / 3;
    this.rect(0, 0, tabW, 64, 'ADMIN', this.tab === 'admin' ? COLORS.accent : COLORS.panel, () => this.setTab('admin'), null, 20);
    this.rect(tabW, 0, tabW, 64, 'SOUNDS', this.tab === 'sounds' ? COLORS.accent : COLORS.panel, () => this.setTab('sounds'), null, 20);
    this.rect(tabW * 2, 0, tabW, 64, 'OWNER', this.tab === 'owner' ? COLORS.accent : COLORS.panel, () => this.setTab('owner'), null, 20);

    if (this.tab === 'admin') this.drawAdmin();
    else if (this.tab === 'sounds') this.drawSounds();
    else this.drawOwner();

    // Status line
    c.fillStyle = COLORS.dim;
    c.font = '18px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(this.status || (this.isHost ? 'HOST' : 'PLAYER'), W / 2, H - 22);

    this.texture.needsUpdate = true;
  }

  drawAdmin() {
    const c = this.ctx2d;
    if (!this.isHost) {
      c.fillStyle = COLORS.text;
      c.font = 'bold 26px monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('HOST ONLY', W / 2, H / 2 - 20);
      c.fillStyle = COLORS.dim;
      c.font = '18px monospace';
      c.fillText('Moderation requires the lobby host', W / 2, H / 2 + 16);
      return;
    }

    const players = this.room.players;
    if (players.length === 0) {
      c.fillStyle = COLORS.dim;
      c.font = '22px monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('No other players', W / 2, 200);
    }

    players.slice(0, 5).forEach((p, i) => {
      const y = 84 + i * 72;
      const muted = this.room.muted.has(p.id);
      c.fillStyle = COLORS.panel;
      c.fillRect(10, y, W - 20, 62);
      c.fillStyle = COLORS.text;
      c.font = 'bold 20px monospace';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText((p.name || p.id).slice(0, 10) + (muted ? ' (M)' : ''), 22, y + 31);
      this.rect(232, y + 10, 80, 42, 'MUTE', muted ? COLORS.ok : COLORS.accent, () => this.toggleMute(p.id), p.id, 16);
      this.rect(320, y + 10, 80, 42, 'KICK', COLORS.accent, () => this.kick(p.id), p.id, 16);
      this.rect(408, y + 10, 84, 42, 'BAN', COLORS.danger, () => this.ban(p.id), p.id, 16);
    });

    this.rect(40, 432, W - 80, 56, 'RESET ROOM', COLORS.danger, () => this.reset(), null, 24);
  }

  drawSounds() {
    // Built-in troll sounds: 3 rows of 2.
    SOUND_LIST.forEach((s, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      this.rect(20 + col * 244, 78 + row * 72, 232, 64, s.label, COLORS.panel, () => this.play(s.key), null, 22);
    });

    // MP4 clips: one page of 3 rows.
    const pages = Math.max(1, Math.ceil(this.clips.length / CLIPS_PER_PAGE));
    this.clipPage = Math.min(this.clipPage, pages - 1);
    const visible = this.clips.slice(this.clipPage * CLIPS_PER_PAGE, this.clipPage * CLIPS_PER_PAGE + CLIPS_PER_PAGE);
    if (visible.length === 0) {
      const c = this.ctx2d;
      c.fillStyle = COLORS.dim;
      c.font = '16px monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('No MP4 clips yet. Tap + MP4.', W / 2, 320);
    }
    visible.forEach((clip, i) => {
      const y = 300 + i * 44;
      const playing = !!(clip.el && !clip.el.paused);
      this.rect(20, y, 340, 38, (playing ? '> ' : '') + clip.label, playing ? COLORS.ok : COLORS.panel, () => this.playClip(clip), null, 16);
      this.rect(368, y, 124, 38, 'DEL', COLORS.danger, () => this.removeClip(clip), null, 16);
    });

    this.rect(20, 440, 160, 36, '+ MP4', COLORS.accent, () => this.addClip(), null, 18);
    this.rect(188, 440, 160, 36, 'PAGE ' + (this.clipPage + 1) + '/' + pages, COLORS.panel, () => this.nextClipPage(), null, 16);
    this.rect(356, 440, 136, 36, 'STOP', COLORS.panel, () => this.stopClips(), null, 18);
  }

  drawOwner() {
    const c = this.ctx2d;
    if (!this.isHost) {
      c.fillStyle = COLORS.text;
      c.font = 'bold 26px monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('HOST ONLY', W / 2, H / 2 - 20);
      c.fillStyle = COLORS.dim;
      c.font = '18px monospace';
      c.fillText('Owner cheats require the lobby host', W / 2, H / 2 + 16);
      return;
    }

    const onOff = (v) => (v ? 'ON' : 'OFF');
    const rows = [
      { label: 'POKE BOT', state: onOff(ownerState.pokeBot), action: () => this.togglePokeBot() },
      { label: 'LONG ARMS', state: onOff(ownerState.longArms), action: () => this.toggleLongArms() },
      { label: 'ARM LENGTH', state: ownerState.longArms ? ownerState.longArmMultiplier + 'x' : 'OFF', action: () => this.cycleArmLength() },
      { label: 'COSMETIC', state: ownerState.cosmeticSteps[ownerState.cosmeticIndex], action: () => this.cycleCosmetic() },
      { label: 'BADGE', state: onOff(ownerState.badge), action: () => this.toggleBadge() },
      { label: 'FLY / NOCLIP', state: onOff(ownerState.fly), action: () => this.toggleFly() },
      { label: 'SPEED', state: ownerState.speed + 'x', action: () => this.cycleSpeed() },
      { label: 'GODMODE', state: onOff(ownerState.godMode), action: () => this.toggleGodMode() },
      { label: 'STALKER', state: ownerState.freezeStalker ? 'FROZEN' : 'ACTIVE', action: () => this.toggleStalkerFreeze() },
      { label: 'STALKER RESET', state: 'TAP', action: () => this.resetStalker() },
      { label: 'ESP', state: onOff(ownerState.esp), action: () => this.toggleEsp() },
    ];

    rows.forEach((r, i) => {
      const y = 68 + i * 36;
      c.fillStyle = COLORS.panel;
      c.fillRect(10, y, W - 20, 32);
      c.fillStyle = COLORS.text;
      c.font = 'bold 16px monospace';
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.fillText(r.label, 22, y + 16);
      const on = r.state !== 'OFF' && r.state !== 'ACTIVE';
      this.rect(300, y + 2, 190, 28, r.state, on ? COLORS.ok : COLORS.accent, r.action, null, 16);
    });
  }

  // Call once per frame; redraws only when the panel changed.
  update() {
    if (!this.mesh.parent) return;
    if (this.dirty) {
      this.draw();
      this.dirty = false;
    }
  }
}
