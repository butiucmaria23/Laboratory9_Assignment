const AudioCtx = window.AudioContext || window.webkitAudioContext;
const ctx = new AudioCtx();

const masterGain = ctx.createGain();
masterGain.gain.value = 0.7;

const analyser = ctx.createAnalyser();
analyser.fftSize = 2048;

masterGain.connect(analyser);
analyser.connect(ctx.destination);

const els = {
  keyboard: document.getElementById("keyboard"),
  volume: document.getElementById("volume"),
  wave: document.getElementById("wave"),
  octDown: document.getElementById("octDown"),
  octUp: document.getElementById("octUp"),
  octVal: document.getElementById("octVal"),
  toggleLabels: document.getElementById("toggleLabels"),
  noteDisplay: document.getElementById("noteDisplay"),
  midiStatus: document.getElementById("midiStatus"),
  attack: document.getElementById("attack"),
  decay: document.getElementById("decay"),
  sustain: document.getElementById("sustain"),
  release: document.getElementById("release"),
  aVal: document.getElementById("aVal"),
  dVal: document.getElementById("dVal"),
  sVal: document.getElementById("sVal"),
  rVal: document.getElementById("rVal"),
};

let octaveShift = 0;
let waveform = "sawtooth";
let adsr = { attack: 0.01, decay: 0.12, sustain: 0.7, release: 0.25 };

const MIN_MIDI = 36;
const MAX_MIDI = 96;

const isBlack = (m) => [1,3,6,8,10].includes(m % 12);

const NOTE_NAMES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
function midiToNoteName(m) {
  const name = NOTE_NAMES[m % 12];
  const oct = Math.floor(m / 12) - 1;
  return `${name}${oct}`;
}
function midiToFreq(m) {
  return Math.pow(2, (m - 69) / 12) * 440;
}

const keyElByMidi = new Map();
function buildKeyboard() {
  els.keyboard.innerHTML = "";
  keyElByMidi.clear();

  const whiteMidis = [];
  for (let m = MIN_MIDI; m <= MAX_MIDI; m++) if (!isBlack(m)) whiteMidis.push(m);

  const whiteKeyEls = [];
  for (const m of whiteMidis) {
    const key = document.createElement("div");
    key.className = "key white";
    key.setAttribute("data-midi", String(m));
    key.setAttribute("data-note", midiToNoteName(m));
    const lab = document.createElement("div");
    lab.className = "labelNote";
    lab.textContent = midiToNoteName(m);
    key.appendChild(lab);

    els.keyboard.appendChild(key);
    keyElByMidi.set(m, key);
    whiteKeyEls.push({ m, el: key });
  }

  const blackOffsets = { 0: null, 1: 0.72, 2: null, 3: 0.72, 4: null, 5: null, 6: 0.72, 7: null, 8: 0.72, 9: null, 10: 0.72, 11: null };

  for (let m = MIN_MIDI; m <= MAX_MIDI; m++) {
    if (!isBlack(m)) continue;
    const prevWhite = m - 1;
    const prevWhiteEl = keyElByMidi.get(prevWhite);
    if (!prevWhiteEl) continue;

    const key = document.createElement("div");
    key.className = "key black";
    key.setAttribute("data-midi", String(m));
    key.setAttribute("data-note", midiToNoteName(m));
    const lab = document.createElement("div");
    lab.className = "labelNote";
    lab.textContent = midiToNoteName(m);
    key.appendChild(lab);

    const rect = prevWhiteEl.getBoundingClientRect();
    const baseLeft = prevWhiteEl.offsetLeft;
    const offset = blackOffsets[m % 12] ?? 0.72;
    key.style.left = `${baseLeft + rect.width * offset}px`;

    els.keyboard.appendChild(key);
    keyElByMidi.set(m, key);
  }
}
buildKeyboard();

const active = new Map();
const pressedNotes = new Set();
let sustainDown = false;
const sustained = new Set();
let pitchBend = 0;

function updateDisplay() {
  if (pressedNotes.size === 0 && sustained.size === 0) {
    els.noteDisplay.textContent = "—";
    return;
  }
  const all = [...new Set([...pressedNotes, ...sustained])].sort((a,b)=>a-b);
  els.noteDisplay.textContent = all.map(m => `${midiToNoteName(m)} (${m})`).join("  |  ");
}

function setKeyActive(midi, on) {
  const el = keyElByMidi.get(midi);
  if (!el) return;
  if (on) el.classList.add("activeKey");
  else el.classList.remove("activeKey");
}

function ensureAudio() {
  if (ctx.state !== "running") ctx.resume();
}

function createVoice(midi, velocity01) {
  const osc = ctx.createOscillator();
  osc.type = waveform;

  const baseFreq = midiToFreq(midi);
  const bendSemis = pitchBend * 2;
  const freq = baseFreq * Math.pow(2, bendSemis / 12);
  osc.frequency.setValueAtTime(freq, ctx.currentTime);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, ctx.currentTime);

  osc.connect(g);
  g.connect(masterGain);

  const now = ctx.currentTime;
  const A = adsr.attack;
  const D = adsr.decay;
  const S = adsr.sustain;

  const peak = Math.max(0.0001, Math.min(1, velocity01));
  const sustainLevel = Math.max(0.0001, peak * S);

  g.gain.cancelScheduledValues(now);
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(peak, now + A);
  g.gain.exponentialRampToValueAtTime(sustainLevel, now + A + D);

  osc.start();

  return { osc, gain: g, midi, baseFreq };
}

function noteOn(midi, velocity01 = 1) {
  if (midi < MIN_MIDI || midi > MAX_MIDI) return;

  ensureAudio();

  if (active.has(midi)) {
    noteOff(midi, true);
  }

  const voice = createVoice(midi, velocity01);
  active.set(midi, voice);

  pressedNotes.add(midi);
  sustained.delete(midi);

  setKeyActive(midi, true);
  updateDisplay();
}

function noteOff(midi, force = false) {
  const voice = active.get(midi);
  if (!voice) {
    pressedNotes.delete(midi);
    setKeyActive(midi, false);
    updateDisplay();
    return;
  }

  pressedNotes.delete(midi);

  if (sustainDown && !force) {
    sustained.add(midi);
    updateDisplay();
    return;
  }

  const now = ctx.currentTime;
  const R = adsr.release;

  voice.gain.gain.cancelScheduledValues(now);
  const current = Math.max(0.0001, voice.gain.gain.value);
  voice.gain.gain.setValueAtTime(current, now);
  voice.gain.gain.exponentialRampToValueAtTime(0.0001, now + R);

  const stopAt = now + R + 0.03;
  voice.osc.stop(stopAt);

  active.delete(midi);
  sustained.delete(midi);

  setKeyActive(midi, false);
  updateDisplay();
}

function releaseAllSustained() {
  const toRelease = [...sustained];
  sustained.clear();
  for (const m of toRelease) noteOff(m, true);
  updateDisplay();
}

function applyPitchBend() {
  const bendSemis = pitchBend * 2;
  const now = ctx.currentTime;
  for (const v of active.values()) {
    const f = v.baseFreq * Math.pow(2, bendSemis / 12);
    v.osc.frequency.setValueAtTime(f, now);
  }
}

function wireMouse() {
  const down = new Set();

  const start = (el) => {
    const midi = Number(el.getAttribute("data-midi"));
    if (Number.isNaN(midi)) return;
    down.add(midi);
    noteOn(midi, 1);
  };

  const end = (midi) => {
    if (!down.has(midi)) return;
    down.delete(midi);
    noteOff(midi);
  };

  els.keyboard.addEventListener("mousedown", (e) => {
    const key = e.target.closest(".key");
    if (!key) return;
    start(key);
  });

  window.addEventListener("mouseup", () => {
    for (const midi of [...down]) end(midi);
  });

  els.keyboard.addEventListener("touchstart", (e) => {
    const key = e.target.closest(".key");
    if (!key) return;
    e.preventDefault();
    start(key);
  }, { passive: false });

  window.addEventListener("touchend", () => {
    for (const midi of [...down]) end(midi);
  });
}
wireMouse();

const baseMap = {
  "z": 48, "s": 49, "x": 50, "d": 51, "c": 52, "v": 53, "g": 54, "b": 55, "h": 56, "n": 57, "j": 58, "m": 59, ",": 60, "l": 61, ".": 62, ";": 63, "/": 64,
  "q": 60, "2": 61, "w": 62, "3": 63, "e": 64, "r": 65, "5": 66, "t": 67, "6": 68, "y": 69, "7": 70, "u": 71, "i": 72, "9": 73, "o": 74, "0": 75, "p": 76, "[": 77, "]": 78,
};

const downKeys = new Set();

function mappedMidi(key) {
  const base = baseMap[key];
  if (base == null) return null;
  const shifted = base + octaveShift * 12;
  if (shifted < MIN_MIDI || shifted > MAX_MIDI) return null;
  return shifted;
}

window.addEventListener("keydown", (e) => {
  if (e.repeat) return;

  if (e.ctrlKey && e.key.toLowerCase() === "l") {
    els.keyboard.classList.toggle("hide-labels");
    return;
  }

  if (e.key === "ArrowUp") { octaveShift = Math.min(2, octaveShift + 1); els.octVal.textContent = String(octaveShift); return; }
  if (e.key === "ArrowDown") { octaveShift = Math.max(-2, octaveShift - 1); els.octVal.textContent = String(octaveShift); return; }

  const k = e.key.toLowerCase();
  const midi = mappedMidi(k);
  if (midi == null) return;

  if (downKeys.has(k)) return;
  downKeys.add(k);
  noteOn(midi, 1);
});

window.addEventListener("keyup", (e) => {
  const k = e.key.toLowerCase();
  if (!downKeys.has(k)) return;
  downKeys.delete(k);

  const midi = mappedMidi(k);
  if (midi == null) return;
  noteOff(midi);
});

els.volume.addEventListener("input", () => {
  masterGain.gain.setValueAtTime(Number(els.volume.value), ctx.currentTime);
});

els.wave.addEventListener("change", () => {
  waveform = els.wave.value;
});

els.octDown.addEventListener("click", () => {
  octaveShift = Math.max(-2, octaveShift - 1);
  els.octVal.textContent = String(octaveShift);
});

els.octUp.addEventListener("click", () => {
  octaveShift = Math.min(2, octaveShift + 1);
  els.octVal.textContent = String(octaveShift);
});

els.toggleLabels.addEventListener("click", () => {
  els.keyboard.classList.toggle("hide-labels");
});

function bindADSR() {
  const sync = () => {
    adsr.attack = Number(els.attack.value);
    adsr.decay = Number(els.decay.value);
    adsr.sustain = Number(els.sustain.value);
    adsr.release = Number(els.release.value);
    els.aVal.textContent = adsr.attack.toFixed(3).replace(/0+$/,"").replace(/\.$/,"");
    els.dVal.textContent = adsr.decay.toFixed(3).replace(/0+$/,"").replace(/\.$/,"");
    els.sVal.textContent = adsr.sustain.toFixed(2);
    els.rVal.textContent = adsr.release.toFixed(3).replace(/0+$/,"").replace(/\.$/,"");
  };
  ["input","change"].forEach(ev=>{
    els.attack.addEventListener(ev, sync);
    els.decay.addEventListener(ev, sync);
    els.sustain.addEventListener(ev, sync);
    els.release.addEventListener(ev, sync);
  });
  sync();
}
bindADSR();

async function initMIDI() {
  if (!navigator.requestMIDIAccess) {
    els.midiStatus.textContent = "MIDI: not supported";
    return;
  }

  try {
    const access = await navigator.requestMIDIAccess();
    const inputs = [...access.inputs.values()];

    const setStatus = () => {
      const ins = [...access.inputs.values()];
      els.midiStatus.textContent = ins.length ? `MIDI: ${ins.length} input(s)` : "MIDI: no inputs";
    };

    const onMsg = (m) => {
      const [status, d1, d2] = m.data;
      const cmd = status & 0xF0;

      if (cmd === 0x90) {
        const note = d1;
        const vel = d2;
        if (vel > 0) {
          noteOn(note, vel / 127);
        } else {
          noteOff(note);
        }
      } else if (cmd === 0x80) {
        noteOff(d1);
      } else if (cmd === 0xB0) {
        const cc = d1;
        const val = d2;
        if (cc === 64) {
          const down = val >= 64;
          sustainDown = down;
          if (!down) releaseAllSustained();
        }
      } else if (cmd === 0xE0) {
        const lsb = d1;
        const msb = d2;
        const value14 = (msb << 7) | lsb;
        const normalized = (value14 - 8192) / 8192;
        pitchBend = Math.max(-1, Math.min(1, normalized));
        applyPitchBend();
      }
    };

    for (const input of inputs) {
      input.onmidimessage = onMsg;
    }

    access.onstatechange = () => {
      for (const input of access.inputs.values()) input.onmidimessage = onMsg;
      setStatus();
    };

    setStatus();
  } catch {
    els.midiStatus.textContent = "MIDI: permission denied";
  }
}
initMIDI();
