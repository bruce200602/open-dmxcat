import { DEMO_RDM_DEVICES, FIXTURE_LIBRARY, GEL_PRESETS } from './fixtures.js';

// =============================================================================
// BLE GATT UUIDs (must match firmware/src/config.h & docs/PROTOCOL.md)
// =============================================================================
const BLE_SVC_UUID          = '4d580001-7c21-4e92-a3d4-6f8b1c0e2a00';
const BLE_CHAR_DMX_TX_UUID  = '4d580002-7c21-4e92-a3d4-6f8b1c0e2a00';
const BLE_CHAR_RX_TEL_UUID  = '4d580003-7c21-4e92-a3d4-6f8b1c0e2a00';
const BLE_CHAR_RDM_CMD_UUID = '4d580004-7c21-4e92-a3d4-6f8b1c0e2a00';
const BLE_CHAR_RDM_RSP_UUID = '4d580005-7c21-4e92-a3d4-6f8b1c0e2a00';
const BLE_CHAR_CTRL_UUID    = '4d580006-7c21-4e92-a3d4-6f8b1c0e2a00';

// =============================================================================
// Application State
// =============================================================================
const state = {
  dmx: new Uint8Array(512),
  grandMaster: 255,
  blackout: false,
  torch: false,
  wifiOn: true,
  bankIndex: 0,       // 0..31 (16 channels per bank)
  unit: 'dec',        // 'dec' | 'pct' | 'hex'
  chaseMode: 'off',
  chaseBpm: 110,
  chasePhase: 0,

  // Patched fixtures
  fixtures: [
    { id: 'fx-1', profileId: 'led-par-rgbw-7ch', name: 'FOH Wash Left', address: 1 },
    { id: 'fx-2', profileId: 'led-par-rgbw-7ch', name: 'FOH Wash Right', address: 8 },
    { id: 'fx-3', profileId: 'moving-spot-12ch', name: 'Upstage Spot 1', address: 17 },
    { id: 'fx-4', profileId: 'etc-s4-led-6ch', name: 'Center Special', address: 33 },
  ],
  selectedFixtureId: 'fx-3',

  // RX Analyzer & Flicker Finder
  rxRunning: false,
  rxLevels: new Uint8Array(512),
  rxMin: new Uint8Array(512).fill(255),
  rxMax: new Uint8Array(512).fill(0),
  rxStats: { active: false, fps: 0, slots: 0, startCode: 0, breakUs: 176, mabUs: 12, errors: 0 },

  // RDM devices
  rdmDevices: [],

  // Active transport
  transport: {
    type: 'demo', // 'demo' | 'ble' | 'ws' | 'serial'
    ws: null,
    bleDevice: null,
    bleChars: {},
    serialPort: null,
    serialWriter: null,
    dirtySlice: null,
  },
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function formatVal(v) {
  if (state.unit === 'pct') return `${Math.round((v / 255) * 100)}%`;
  if (state.unit === 'hex') return v.toString(16).toUpperCase().padStart(2, '0');
  return String(v);
}

function getEffectiveUniverse() {
  const out = new Uint8Array(512);
  if (state.blackout) return out;
  const scale = state.grandMaster / 255;
  for (let i = 0; i < 512; i++) {
    out[i] = Math.round(state.dmx[i] * scale);
  }
  return out;
}

function getProfile(profileId) {
  return FIXTURE_LIBRARY.find((p) => p.id === profileId) || FIXTURE_LIBRARY[0];
}

function getChannelLabel(ch1) {
  for (const fx of state.fixtures) {
    const prof = getProfile(fx.profileId);
    const offset = ch1 - fx.address;
    if (offset >= 0 && offset < prof.channels.length) {
      return `${fx.name.split(' ')[0]}:${prof.channels[offset].name}`;
    }
  }
  return '';
}

// =============================================================================
// DMX Mutation & Hardware Transport Layer
// =============================================================================
function setDmxChannel(ch1, val, skipSync = false) {
  if (ch1 < 1 || ch1 > 512) return;
  const clamped = Math.max(0, Math.min(255, Math.round(val)));
  state.dmx[ch1 - 1] = clamped;
  if (!skipSync) scheduleHardwareSync(ch1, 1);
}

function setDmxSlice(startCh1, values) {
  for (let i = 0; i < values.length; i++) {
    if (startCh1 + i <= 512) {
      state.dmx[startCh1 - 1 + i] = Math.max(0, Math.min(255, Math.round(values[i])));
    }
  }
  scheduleHardwareSync(startCh1, values.length);
}

let syncScheduled = false;
function scheduleHardwareSync(startCh1 = 1, count = 512) {
  if (!state.transport.dirtySlice) {
    state.transport.dirtySlice = { start: startCh1, end: Math.min(512, startCh1 + count - 1) };
  } else {
    state.transport.dirtySlice.start = Math.min(state.transport.dirtySlice.start, startCh1);
    state.transport.dirtySlice.end = Math.max(state.transport.dirtySlice.end, Math.min(512, startCh1 + count - 1));
  }
  if (syncScheduled) return;
  syncScheduled = true;
  requestAnimationFrame(() => {
    syncScheduled = false;
    flushDmxToHardware();
    refreshLiveViews();
  });
}

function buildBinarySlicePacket(startCh1, sliceBytes) {
  const pkt = new Uint8Array(5 + sliceBytes.length);
  pkt[0] = 0x01; // DMX_OP_SET_SLICE
  pkt[1] = startCh1 & 0xff;
  pkt[2] = (startCh1 >> 8) & 0xff;
  pkt[3] = sliceBytes.length & 0xff;
  pkt[4] = (sliceBytes.length >> 8) & 0xff;
  pkt.set(sliceBytes, 5);
  return pkt;
}

async function flushDmxToHardware() {
  const dirty = state.transport.dirtySlice || { start: 1, end: 512 };
  state.transport.dirtySlice = null;
  const eff = getEffectiveUniverse();

  if (state.transport.type === 'ws' && state.transport.ws?.readyState === WebSocket.OPEN) {
    const slice = eff.subarray(dirty.start - 1, dirty.end);
    state.transport.ws.send(buildBinarySlicePacket(dirty.start, slice));
  } else if (state.transport.type === 'ble' && state.transport.bleChars.dmxTx) {
    // Chunk <= 180 bytes per BLE MTU write
    const CHUNK = 180;
    for (let ch = dirty.start; ch <= dirty.end; ch += CHUNK) {
      const end = Math.min(dirty.end, ch + CHUNK - 1);
      const pkt = buildBinarySlicePacket(ch, eff.subarray(ch - 1, end));
      try {
        await state.transport.bleChars.dmxTx.writeValueWithoutResponse(pkt);
      } catch {
        // Ignore transient BLE congestion
      }
    }
  } else if (state.transport.type === 'serial' && state.transport.serialWriter) {
    // Enttec DMX USB Pro Label 0x06 frame: [0x7E, 0x06, lenLo, lenHi, 0x00, ch1..ch512, 0xE7]
    const payloadLen = 513;
    const frame = new Uint8Array(4 + payloadLen + 1);
    frame[0] = 0x7e;
    frame[1] = 0x06;
    frame[2] = payloadLen & 0xff;
    frame[3] = (payloadLen >> 8) & 0xff;
    frame[4] = 0x00; // DMX Start Code
    frame.set(eff, 5);
    frame[frame.length - 1] = 0xe7;
    try {
      await state.transport.serialWriter.write(frame);
    } catch {
      disconnectHardware();
    }
  }
}

async function sendControlJson(obj) {
  const str = JSON.stringify(obj);
  if (state.transport.type === 'ws' && state.transport.ws?.readyState === WebSocket.OPEN) {
    state.transport.ws.send(str);
  } else if (state.transport.type === 'ble') {
    const ch = obj.type?.startsWith('rdm') ? state.transport.bleChars.rdmCmd : state.transport.bleChars.ctrl;
    if (ch) {
      await ch.writeValue(new TextEncoder().encode(str));
    }
  } else if (state.transport.type === 'serial' && state.transport.serialWriter) {
    await state.transport.serialWriter.write(new TextEncoder().encode(str + '\n'));
  }
}

function handleIncomingTelemetry(msg) {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'status') {
    if (typeof msg.batteryPct === 'number') {
      $('batteryBadge').textContent = `BAT ${msg.batteryPct}%`;
    }
    if (typeof msg.torch === 'boolean') {
      state.torch = msg.torch;
      $('btnTorch').textContent = state.torch ? 'Torch ON' : 'Torch OFF';
      $('btnTorch').classList.toggle('btn-primary', state.torch);
    }
    if (typeof msg.wifiOn === 'boolean') {
      state.wifiOn = msg.wifiOn;
      $('btnEcoMode').textContent = state.wifiOn ? 'Wi-Fi ON' : 'BLE ECO';
      $('btnEcoMode').classList.toggle('btn-emerald', !state.wifiOn);
    }
    if (msg.wifiIp) {
      $('subtitleStatus').textContent = `${msg.protocol?.toUpperCase() || 'DMX'} U${msg.universe ?? 0} • ${msg.wifiIp}`;
    }
  } else if (msg.type === 'rxStats') {
    state.rxStats = {
      active: Boolean(msg.active),
      fps: Number(msg.fps) || 0,
      slots: Number(msg.slots) || 0,
      startCode: Number(msg.startCode) || 0,
      breakUs: Number(msg.breakUs) || 176,
      mabUs: Number(msg.mabUs) || 12,
      errors: Number(msg.errors) || 0,
    };
    if (Array.isArray(msg.levels)) {
      for (let i = 0; i < Math.min(512, msg.levels.length); i++) {
        const v = msg.levels[i] & 0xff;
        state.rxLevels[i] = v;
        if (v < state.rxMin[i]) state.rxMin[i] = v;
        if (v > state.rxMax[i]) state.rxMax[i] = v;
      }
    }
    renderAnalyzer();
  } else if (msg.type === 'rdmDevices' && Array.isArray(msg.devices)) {
    state.rdmDevices = msg.devices;
    $('rdmStatusText').textContent = `Found ${msg.devices.length} RDM responder(s)`;
    renderRdmTable();
  } else if (msg.type === 'rdmNotice') {
    $('rdmStatusText').textContent = msg.message;
    showToast(msg.message);
  }
}

function setTransportBadge(type, text, dotClass = 'ok') {
  state.transport.type = type;
  $('transportLabel').textContent = text;
  $('transportDot').className = `dot ${dotClass}`;
}

async function disconnectHardware() {
  if (state.transport.ws) {
    try { state.transport.ws.close(); } catch {}
    state.transport.ws = null;
  }
  if (state.transport.bleDevice?.gatt?.connected) {
    try { state.transport.bleDevice.gatt.disconnect(); } catch {}
  }
  state.transport.bleDevice = null;
  state.transport.bleChars = {};
  if (state.transport.serialWriter) {
    try { state.transport.serialWriter.releaseLock(); } catch {}
    state.transport.serialWriter = null;
  }
  if (state.transport.serialPort) {
    try { await state.transport.serialPort.close(); } catch {}
    state.transport.serialPort = null;
  }
  setTransportBadge('demo', 'DEMO RIG', 'ok');
  $('subtitleStatus').textContent = 'ESP32-S3 Isolated DMX512 / RDM Field Tool';
}

async function connectBle() {
  if (!navigator.bluetooth) {
    showToast('Web Bluetooth requires Chrome/Edge over HTTPS or localhost.');
    return;
  }
  try {
    await disconnectHardware();
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [BLE_SVC_UUID] }, { namePrefix: 'OpenDMXcat' }],
      optionalServices: [BLE_SVC_UUID],
    });
    const server = await device.gatt.connect();
    const svc = await server.getPrimaryService(BLE_SVC_UUID);
    const [dmxTx, rxTel, rdmCmd, rdmRsp, ctrl] = await Promise.all([
      svc.getCharacteristic(BLE_CHAR_DMX_TX_UUID),
      svc.getCharacteristic(BLE_CHAR_RX_TEL_UUID),
      svc.getCharacteristic(BLE_CHAR_RDM_CMD_UUID),
      svc.getCharacteristic(BLE_CHAR_RDM_RSP_UUID),
      svc.getCharacteristic(BLE_CHAR_CTRL_UUID),
    ]);

    state.transport.bleDevice = device;
    state.transport.bleChars = { dmxTx, rxTel, rdmCmd, rdmRsp, ctrl };

    await ctrl.startNotifications();
    ctrl.addEventListener('characteristicvaluechanged', (e) => {
      try {
        handleIncomingTelemetry(JSON.parse(new TextDecoder().decode(e.target.value)));
      } catch {}
    });

    await rdmRsp.startNotifications();
    rdmRsp.addEventListener('characteristicvaluechanged', (e) => {
      try {
        handleIncomingTelemetry(JSON.parse(new TextDecoder().decode(e.target.value)));
      } catch {}
    });

    await rxTel.startNotifications();
    rxTel.addEventListener('characteristicvaluechanged', (e) => {
      const dv = e.target.value;
      if (dv.byteLength >= 12) {
        const levels = [];
        for (let i = 12; i < dv.byteLength; i++) levels.push(dv.getUint8(i));
        handleIncomingTelemetry({
          type: 'rxStats',
          active: dv.getUint8(0) === 1,
          startCode: dv.getUint8(1),
          fps: dv.getUint16(2, true) / 10,
          slots: dv.getUint16(4, true),
          errors: dv.getUint16(6, true),
          breakUs: dv.getUint16(8, true),
          mabUs: dv.getUint16(10, true),
          levels,
        });
      }
    });

    device.addEventListener('gattserverdisconnected', () => {
      disconnectHardware();
      showToast('BLE dongle disconnected');
    });

    setTransportBadge('ble', `BLE: ${device.name || 'OpenDMXcat'}`, 'ok');
    $('connectModal').classList.remove('open');
    scheduleHardwareSync(1, 512);
    showToast(`Paired with ${device.name || 'OpenDMXcat'} over BLE`);
  } catch (err) {
    showToast(`BLE connect cancelled/failed: ${err.message}`);
  }
}

async function connectWebSocket() {
  const url = $('wsUrlInput').value.trim();
  const protocol = $('netProtoSelect').value;
  const universe = Number($('netUniInput').value) || 0;
  const targetHost = $('netHostInput').value.trim() || '255.255.255.255';

  await disconnectHardware();
  try {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      state.transport.ws = ws;
      setTransportBadge('ws', `WS ${protocol.toUpperCase()} U${universe}`, 'ok');
      sendControlJson({ type: 'netConfig', protocol, universe, targetHost });
      scheduleHardwareSync(1, 512);
      $('connectModal').classList.remove('open');
      showToast(`Connected to ${url}`);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        try { handleIncomingTelemetry(JSON.parse(ev.data)); } catch {}
      }
    };
    ws.onerror = () => showToast(`WebSocket error connecting to ${url}`);
    ws.onclose = () => {
      if (state.transport.type === 'ws') {
        disconnectHardware();
        showToast('WebSocket disconnected');
      }
    };
  } catch (err) {
    showToast(`Invalid WebSocket URL: ${err.message}`);
  }
}

async function connectSerial() {
  if (!navigator.serial) {
    showToast('WebSerial requires Chrome or Edge on desktop.');
    return;
  }
  try {
    await disconnectHardware();
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    state.transport.serialPort = port;
    state.transport.serialWriter = port.writable.getWriter();
    setTransportBadge('serial', 'USB ENTTEC PRO', 'ok');
    $('connectModal').classList.remove('open');
    scheduleHardwareSync(1, 512);
    showToast('USB-C Enttec DMX USB Pro connected');
  } catch (err) {
    showToast(`USB Serial error: ${err.message}`);
  }
}

// =============================================================================
// Tab 1: DMX Controller (16-Ch Faders, Syntax Bar, Chase, 512 Universe Grid)
// =============================================================================
function initControllerUi() {
  const bankSel = $('bankSelect');
  bankSel.innerHTML = '';
  for (let b = 0; b < 32; b++) {
    const s = b * 16 + 1;
    const e = s + 15;
    const opt = document.createElement('option');
    opt.value = String(b);
    opt.textContent = `Ch ${s}–${e}`;
    bankSel.appendChild(opt);
  }

  bankSel.addEventListener('change', () => {
    state.bankIndex = Number(bankSel.value);
    renderFaderBank();
    renderUniverseGrid();
  });
  $('btnBankPrev').addEventListener('click', () => {
    state.bankIndex = (state.bankIndex + 31) % 32;
    bankSel.value = String(state.bankIndex);
    renderFaderBank();
    renderUniverseGrid();
  });
  $('btnBankNext').addEventListener('click', () => {
    state.bankIndex = (state.bankIndex + 1) % 32;
    bankSel.value = String(state.bankIndex);
    renderFaderBank();
    renderUniverseGrid();
  });
  $('unitSelect').addEventListener('change', (e) => {
    state.unit = e.target.value;
    renderFaderBank();
  });

  $('grandMaster').addEventListener('input', (e) => {
    state.grandMaster = Number(e.target.value);
    $('grandMasterVal').textContent = `${Math.round((state.grandMaster / 255) * 100)}%`;
    scheduleHardwareSync(1, 512);
  });

  $('btnAllZero').addEventListener('click', () => {
    state.dmx.fill(0);
    scheduleHardwareSync(1, 512);
    showToast('Universe zeroed');
  });

  $('btnAllFull').addEventListener('click', () => {
    const start = state.bankIndex * 16 + 1;
    setDmxSlice(start, new Uint8Array(16).fill(255));
  });

  $('chaseMode').addEventListener('change', (e) => {
    state.chaseMode = e.target.value;
  });
  $('chaseBpm').addEventListener('input', (e) => {
    state.chaseBpm = Number(e.target.value);
    $('chaseBpmVal').textContent = String(state.chaseBpm);
  });

  // Console Command Syntax Parser (e.g. "1@255", "1-8@50%", "1+3+5@FL", "CLEAR")
  $('cmdForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = $('cmdInput').value.trim().toUpperCase();
    if (!raw) return;
    if (raw === 'CLEAR' || raw === 'ZERO') {
      state.dmx.fill(0);
      scheduleHardwareSync(1, 512);
      $('cmdInput').value = '';
      showToast('Cleared all 512 channels');
      return;
    }
    const parts = raw.split('@');
    if (parts.length !== 2) {
      showToast('Format: 1@255, 1-16@50%, or 1+4@FL');
      return;
    }
    const targetExpr = parts[0].trim();
    const levelExpr = parts[1].trim();
    let val = 0;
    if (levelExpr === 'FL' || levelExpr === 'FULL') val = 255;
    else if (levelExpr === 'OUT') val = 0;
    else if (levelExpr.endsWith('%')) val = Math.round((parseFloat(levelExpr) / 100) * 255);
    else val = parseInt(levelExpr, 10);

    if (Number.isNaN(val)) {
      showToast('Invalid level value');
      return;
    }
    val = Math.max(0, Math.min(255, val));

    const channels = new Set();
    for (const seg of targetExpr.split(/[+,]/)) {
      const range = seg.trim().split(/[-–]|THRU/i);
      if (range.length === 2) {
        const a = Math.max(1, parseInt(range[0], 10));
        const b = Math.min(512, parseInt(range[1], 10));
        for (let c = Math.min(a, b); c <= Math.max(a, b); c++) channels.add(c);
      } else {
        const c = parseInt(seg.trim(), 10);
        if (c >= 1 && c <= 512) channels.add(c);
      }
    }
    channels.forEach((c) => setDmxChannel(c, val, true));
    scheduleHardwareSync(1, 512);
    $('cmdInput').value = '';
    showToast(`Set ${channels.size} channel(s) to ${val}`);
  });

  // Build 512-cell universe grid once
  const grid = $('universeGrid');
  grid.innerHTML = '';
  for (let ch = 1; ch <= 512; ch++) {
    const cell = document.createElement('div');
    cell.className = 'uni-cell';
    cell.dataset.ch = String(ch);
    cell.textContent = String(ch);
    cell.addEventListener('click', () => {
      state.bankIndex = Math.floor((ch - 1) / 16);
      $('bankSelect').value = String(state.bankIndex);
      renderFaderBank();
      renderUniverseGrid();
    });
    grid.appendChild(cell);
  }
}

function renderFaderBank() {
  const wrap = $('faderBank');
  wrap.innerHTML = '';
  const startCh = state.bankIndex * 16 + 1;

  for (let i = 0; i < 16; i++) {
    const ch = startCh + i;
    const val = state.dmx[ch - 1];
    const lbl = getChannelLabel(ch);

    const strip = document.createElement('div');
    strip.className = 'fader-strip';
    strip.innerHTML = `
      <div class="fader-ch">${String(ch).padStart(3, '0')}</div>
      <div class="fader-val" id="fval-${ch}">${formatVal(val)}</div>
      <div class="fader-track-wrap">
        <input class="fader-slider" type="range" min="0" max="255" value="${val}" data-ch="${ch}" aria-label="DMX Channel ${ch}" />
      </div>
      <div class="fader-label" title="${lbl || `Ch ${ch}`}">${lbl || '—'}</div>
      <button class="bump-btn" type="button" data-bump="${ch}">FLASH</button>
    `;

    const slider = strip.querySelector('input');
    slider.addEventListener('input', (e) => {
      setDmxChannel(ch, Number(e.target.value));
    });

    const bump = strip.querySelector('.bump-btn');
    let prev = 0;
    const onDown = () => {
      prev = state.dmx[ch - 1];
      setDmxChannel(ch, 255);
    };
    const onUp = () => setDmxChannel(ch, prev);
    bump.addEventListener('pointerdown', onDown);
    bump.addEventListener('pointerup', onUp);
    bump.addEventListener('pointerleave', () => {
      if (bump.matches(':active')) onUp();
    });

    wrap.appendChild(strip);
  }
}

function updateFaderBankValues() {
  const startCh = state.bankIndex * 16 + 1;
  for (let i = 0; i < 16; i++) {
    const ch = startCh + i;
    const val = state.dmx[ch - 1];
    const valEl = $(`fval-${ch}`);
    if (valEl) valEl.textContent = formatVal(val);
    const input = document.querySelector(`.fader-slider[data-ch="${ch}"]`);
    if (input && document.activeElement !== input) {
      input.value = String(val);
    }
  }
}

function renderUniverseGrid() {
  const cells = $('universeGrid').children;
  const bankStart = state.bankIndex * 16 + 1;
  const bankEnd = bankStart + 15;
  let activeCount = 0;

  for (let i = 0; i < 512; i++) {
    const ch = i + 1;
    const v = state.blackout ? 0 : Math.round((state.dmx[i] * state.grandMaster) / 255);
    const cell = cells[i];
    if (v > 0) activeCount++;
    cell.classList.toggle('in-bank', ch >= bankStart && ch <= bankEnd);
    if (v > 0) {
      const alpha = (0.15 + (v / 255) * 0.78).toFixed(2);
      cell.style.background = `rgba(245, 158, 11, ${alpha})`;
      cell.style.color = v > 150 ? '#111317' : '#eef1f6';
    } else {
      cell.style.background = '#141820';
      cell.style.color = '#68738a';
    }
  }
  $('activeChannelsSummary').textContent = `${activeCount} active / 512 slots${state.blackout ? ' (BLACKOUT)' : ''}`;
}

// =============================================================================
// Tab 2: Fixture Library, Patching, Color Picker & 16-Bit XY Pan/Tilt
// =============================================================================
function applyFixtureDefaults(fx) {
  const prof = getProfile(fx.profileId);
  prof.channels.forEach((c, idx) => {
    setDmxChannel(fx.address + idx, c.default ?? 0, true);
  });
  scheduleHardwareSync(fx.address, prof.channels.length);
}

function getFixtureRgb(fx) {
  const prof = getProfile(fx.profileId);
  let r = 245, g = 180, b = 80, dim = 255;
  let hasColor = false;
  prof.channels.forEach((c, idx) => {
    const v = state.dmx[fx.address - 1 + idx];
    if (c.type === 'red') { r = v; hasColor = true; }
    if (c.type === 'green') { g = v; hasColor = true; }
    if (c.type === 'blue') { b = v; hasColor = true; }
    if (c.type === 'dimmer') dim = v;
  });
  const s = dim / 255;
  if (!hasColor) return `rgb(${Math.round(255 * s)}, ${Math.round(210 * s)}, ${Math.round(130 * s)})`;
  return `rgb(${Math.round(r * s)}, ${Math.round(g * s)}, ${Math.round(b * s)})`;
}

function detectPatchConflicts() {
  const owner = new Map();
  const conflicts = [];
  for (const fx of state.fixtures) {
    const prof = getProfile(fx.profileId);
    for (let i = 0; i < prof.channels.length; i++) {
      const ch = fx.address + i;
      if (owner.has(ch)) {
        conflicts.push(`Ch ${ch}: ${owner.get(ch)} overlaps ${fx.name}`);
      } else {
        owner.set(ch, fx.name);
      }
    }
  }
  return conflicts;
}

function renderFixtureList() {
  const list = $('fixtureList');
  list.innerHTML = '';

  const conflicts = detectPatchConflicts();
  const banner = $('patchConflictBanner');
  if (conflicts.length > 0) {
    banner.style.display = 'block';
    banner.textContent = `Address overlap detected: ${conflicts.slice(0, 3).join(' • ')}`;
  } else {
    banner.style.display = 'none';
  }

  for (const fx of state.fixtures) {
    const prof = getProfile(fx.profileId);
    const endCh = fx.address + prof.channels.length - 1;
    const item = document.createElement('div');
    item.className = `fixture-item ${fx.id === state.selectedFixtureId ? 'selected' : ''}`;
    item.innerHTML = `
      <div style="display:flex; align-items:center; gap:10px; min-width:0;">
        <div class="fixture-swatch" style="background:${getFixtureRgb(fx)}"></div>
        <div style="min-width:0;">
          <div style="font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${fx.name}</div>
          <div class="mono" style="font-size:11px; color:var(--text-muted);">${prof.model}</div>
        </div>
      </div>
      <div class="mono" style="font-size:12px; color:var(--amber); white-space:nowrap;">${fx.address}–${endCh}</div>
    `;
    item.addEventListener('click', () => {
      state.selectedFixtureId = fx.id;
      renderFixtureList();
      renderFixtureInspector();
    });
    list.appendChild(item);
  }
}

function renderFixtureInspector() {
  const fx = state.fixtures.find((f) => f.id === state.selectedFixtureId);
  if (!fx) {
    $('inspTitle').textContent = 'No Fixture Selected';
    $('inspSubtitle').textContent = 'Click + Patch to add a fixture';
    $('inspColorBox').style.display = 'none';
    $('inspPanTiltBox').style.display = 'none';
    $('inspParams').innerHTML = '';
    return;
  }

  const prof = getProfile(fx.profileId);
  $('inspTitle').textContent = fx.name;
  $('inspSubtitle').textContent = `${prof.manufacturer} ${prof.model} • DMX ${fx.address}–${fx.address + prof.channels.length - 1}`;

  const types = new Set(prof.channels.map((c) => c.type));
  const hasRgb = types.has('red') && types.has('green') && types.has('blue');
  const hasPt = types.has('pan') && types.has('tilt');

  $('inspColorBox').style.display = hasRgb ? 'block' : 'none';
  $('inspPanTiltBox').style.display = hasPt ? 'block' : 'none';

  // Render parameter sliders
  const paramsEl = $('inspParams');
  paramsEl.innerHTML = '';
  prof.channels.forEach((c, idx) => {
    const ch = fx.address + idx;
    const val = state.dmx[ch - 1];
    const row = document.createElement('div');
    row.className = 'param-row';
    row.innerHTML = `
      <div style="font-size:12px;">${c.name} <span class="mono" style="color:var(--text-dim);">(${ch})</span></div>
      <input type="range" min="0" max="255" value="${val}" data-param-ch="${ch}" />
      <div class="mono" style="text-align:right; font-size:12px;" id="pval-${ch}">${val}</div>
    `;
    row.querySelector('input').addEventListener('input', (e) => {
      setDmxChannel(ch, Number(e.target.value));
      updateInspectorLiveReadouts();
    });
    paramsEl.appendChild(row);
  });

  updateInspectorLiveReadouts();
}

function updateInspectorLiveReadouts() {
  const fx = state.fixtures.find((f) => f.id === state.selectedFixtureId);
  if (!fx) return;
  const prof = getProfile(fx.profileId);

  let r = 0, g = 0, b = 0, pan16 = 32768, tilt16 = 32768;
  prof.channels.forEach((c, idx) => {
    const ch = fx.address + idx;
    const v = state.dmx[ch - 1];
    const pv = $(`pval-${ch}`);
    if (pv) pv.textContent = String(v);
    const sl = document.querySelector(`input[data-param-ch="${ch}"]`);
    if (sl && document.activeElement !== sl) sl.value = String(v);

    if (c.type === 'red') r = v;
    if (c.type === 'green') g = v;
    if (c.type === 'blue') b = v;
    if (c.type === 'pan') pan16 = (v << 8) | (pan16 & 0xff);
    if (c.type === 'pan_fine') pan16 = (pan16 & 0xff00) | v;
    if (c.type === 'tilt') tilt16 = (v << 8) | (tilt16 & 0xff);
    if (c.type === 'tilt_fine') tilt16 = (tilt16 & 0xff00) | v;
  });

  $('inspRgbReadout').textContent = `R:${r} G:${g} B:${b}`;
  const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  if (document.activeElement !== $('inspColorPicker')) $('inspColorPicker').value = hex;

  const px = (pan16 / 65535) * 100;
  const py = (tilt16 / 65535) * 100;
  $('xyReticle').style.left = `${px}%`;
  $('xyReticle').style.top = `${py}%`;
  $('xyReadout').textContent = `Pan ${((pan16 / 65535) * 540).toFixed(1)}° | Tilt ${((tilt16 / 65535) * 270).toFixed(1)}°`;
}

function setFixtureColor(r, g, b, w = null) {
  const fx = state.fixtures.find((f) => f.id === state.selectedFixtureId);
  if (!fx) return;
  const prof = getProfile(fx.profileId);
  prof.channels.forEach((c, idx) => {
    const ch = fx.address + idx;
    if (c.type === 'red') setDmxChannel(ch, r, true);
    if (c.type === 'green') setDmxChannel(ch, g, true);
    if (c.type === 'blue') setDmxChannel(ch, b, true);
    if (c.type === 'white' && w !== null) setDmxChannel(ch, w, true);
  });
  scheduleHardwareSync(fx.address, prof.channels.length);
  updateInspectorLiveReadouts();
}

function initFixturesUi() {
  // Populate gel presets
  const gelGrid = $('gelGrid');
  gelGrid.innerHTML = '';
  for (const gel of GEL_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gel-btn';
    btn.innerHTML = `
      <div class="gel-bar" style="background:rgb(${gel.rgb.join(',')})"></div>
      <div class="mono" style="font-weight:700;">${gel.code}</div>
      <div style="color:var(--text-muted); font-size:10px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${gel.name}</div>
    `;
    btn.addEventListener('click', () => setFixtureColor(gel.rgb[0], gel.rgb[1], gel.rgb[2], gel.w));
    gelGrid.appendChild(btn);
  }

  $('inspColorPicker').addEventListener('input', (e) => {
    const hex = e.target.value;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    setFixtureColor(r, g, b, Math.min(r, g, b));
  });

  // 16-bit XY Pad dragging
  const pad = $('xyPad');
  let dragging = false;
  const applyPad = (ev) => {
    const fx = state.fixtures.find((f) => f.id === state.selectedFixtureId);
    if (!fx) return;
    const rect = pad.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    const pan16 = Math.round(nx * 65535);
    const tilt16 = Math.round(ny * 65535);
    const prof = getProfile(fx.profileId);
    prof.channels.forEach((c, idx) => {
      const ch = fx.address + idx;
      if (c.type === 'pan') setDmxChannel(ch, (pan16 >> 8) & 0xff, true);
      if (c.type === 'pan_fine') setDmxChannel(ch, pan16 & 0xff, true);
      if (c.type === 'tilt') setDmxChannel(ch, (tilt16 >> 8) & 0xff, true);
      if (c.type === 'tilt_fine') setDmxChannel(ch, tilt16 & 0xff, true);
    });
    scheduleHardwareSync(fx.address, prof.channels.length);
    updateInspectorLiveReadouts();
  };
  pad.addEventListener('pointerdown', (e) => { dragging = true; pad.setPointerCapture(e.pointerId); applyPad(e); });
  pad.addEventListener('pointermove', (e) => { if (dragging) applyPad(e); });
  pad.addEventListener('pointerup', () => { dragging = false; });

  $('btnXyCenter').addEventListener('click', () => {
    const fx = state.fixtures.find((f) => f.id === state.selectedFixtureId);
    if (!fx) return;
    const prof = getProfile(fx.profileId);
    prof.channels.forEach((c, idx) => {
      const ch = fx.address + idx;
      if (c.type === 'pan' || c.type === 'tilt') setDmxChannel(ch, 128, true);
      if (c.type === 'pan_fine' || c.type === 'tilt_fine') setDmxChannel(ch, 0, true);
    });
    scheduleHardwareSync(fx.address, prof.channels.length);
    updateInspectorLiveReadouts();
  });

  $('btnInspLocate').addEventListener('click', () => {
    const fx = state.fixtures.find((f) => f.id === state.selectedFixtureId);
    if (!fx) return;
    const prof = getProfile(fx.profileId);
    prof.channels.forEach((c, idx) => {
      const ch = fx.address + idx;
      if (['dimmer', 'red', 'green', 'blue', 'white'].includes(c.type)) setDmxChannel(ch, 255, true);
      if (['pan', 'tilt', 'zoom', 'focus'].includes(c.type)) setDmxChannel(ch, 128, true);
      if (c.type === 'strobe') setDmxChannel(ch, 0, true);
    });
    scheduleHardwareSync(fx.address, prof.channels.length);
    updateInspectorLiveReadouts();
    showToast(`Located ${fx.name}`);
  });

  $('btnInspDelete').addEventListener('click', () => {
    const idx = state.fixtures.findIndex((f) => f.id === state.selectedFixtureId);
    if (idx === -1) return;
    const removed = state.fixtures.splice(idx, 1)[0];
    state.selectedFixtureId = state.fixtures[0]?.id || null;
    renderFixtureList();
    renderFixtureInspector();
    renderFaderBank();
    showToast(`Unpatched ${removed.name}`);
  });

  // Patch modal
  const profSel = $('patchProfileSelect');
  profSel.innerHTML = '';
  for (const p of FIXTURE_LIBRARY) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.manufacturer} — ${p.model} (${p.channels.length}ch)`;
    profSel.appendChild(opt);
  }

  $('btnOpenPatch').addEventListener('click', () => {
    // Auto-suggest next free DMX address
    let nextAddr = 1;
    for (const fx of state.fixtures) {
      const end = fx.address + getProfile(fx.profileId).channels.length;
      if (end > nextAddr) nextAddr = end;
    }
    $('patchAddrInput').value = String(Math.min(512, nextAddr));
    $('patchNameInput').value = '';
    $('patchModal').classList.add('open');
  });

  const closePatch = () => $('patchModal').classList.remove('open');
  $('btnClosePatch').addEventListener('click', closePatch);
  $('btnCancelPatch').addEventListener('click', closePatch);
  $('btnConfirmPatch').addEventListener('click', () => {
    const profileId = $('patchProfileSelect').value;
    const prof = getProfile(profileId);
    const addr = Math.max(1, Math.min(512, Number($('patchAddrInput').value) || 1));
    const name = $('patchNameInput').value.trim() || `${prof.model.split(' ')[0]} @${addr}`;
    const fx = { id: `fx-${Date.now()}`, profileId, name, address: addr };
    state.fixtures.push(fx);
    state.selectedFixtureId = fx.id;
    applyFixtureDefaults(fx);
    renderFixtureList();
    renderFixtureInspector();
    renderFaderBank();
    closePatch();
    showToast(`Patched ${name} at DMX ${addr}`);
  });
}

// =============================================================================
// Tab 3: DMX512 Analyzer (RX) & ANSI E1.20 RDM Manager
// =============================================================================
function renderAnalyzer() {
  const st = state.rxStats;
  $('rxDot').className = `dot ${st.active ? 'rx' : ''}`;
  $('rxStateText').textContent = st.active ? 'DMX SIGNAL LOCK' : (state.rxRunning ? 'WAITING FOR DMX' : 'RX STANDBY');
  $('kpiFps').textContent = `${st.fps.toFixed(1)} Hz`;
  $('kpiSlots').textContent = String(st.slots);
  $('kpiSc').textContent = `0x${st.startCode.toString(16).toUpperCase().padStart(2, '0')}`;
  $('kpiTiming').textContent = `${st.breakUs} / ${st.mabUs} µs`;
  $('kpiErrors').textContent = String(st.errors);

  let flickerChannels = [];
  for (let i = 0; i < 512; i++) {
    if (state.rxMax[i] > state.rxMin[i] && state.rxMin[i] < 255) {
      flickerChannels.push({ ch: i + 1, min: state.rxMin[i], max: state.rxMax[i] });
    }
  }
  $('kpiFlicker').textContent = String(flickerChannels.length);
  $('flickerSummary').textContent = flickerChannels.length
    ? `Flicker detected on ${flickerChannels.slice(0, 6).map((f) => `Ch${f.ch}(${f.min}–${f.max})`).join(', ')}${flickerChannels.length > 6 ? '…' : ''}`
    : 'No channel flicker detected since last reset.';

  // Draw DMX bar scope canvas (first 96 slots zoomed + mini overview)
  const canvas = $('rxScopeCanvas');
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.fillStyle = '#0b0d11';
  ctx.fillRect(0, 0, W, H);

  // Reference grid lines
  ctx.strokeStyle = '#1d222e';
  ctx.lineWidth = 1;
  for (const pct of [0.25, 0.5, 0.75]) {
    const y = Math.round(H * pct);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  const barSlots = 64;
  const barW = W / barSlots;
  for (let i = 0; i < barSlots; i++) {
    const v = state.rxLevels[i];
    const barH = (v / 255) * (H - 22);
    const flickering = state.rxMax[i] > state.rxMin[i] && state.rxMin[i] < 255;
    ctx.fillStyle = flickering ? '#f59e0b' : '#06b6d4';
    ctx.fillRect(i * barW + 2, H - 16 - barH, Math.max(2, barW - 4), barH);

    if ((i + 1) % 8 === 1) {
      ctx.fillStyle = '#68738a';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(String(i + 1), i * barW + 2, H - 4);
    }
  }
}

function renderRdmTable() {
  const tbody = $('rdmTableBody');
  if (!state.rdmDevices.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="color:var(--text-muted);">No RDM devices found yet.</td></tr>';
    return;
  }
  tbody.innerHTML = '';
  for (const dev of state.rdmDevices) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="mono" style="color:var(--amber);">${dev.uid}</td>
      <td>
        <strong>${dev.label || dev.model}</strong>
        <div style="font-size:11px; color:var(--text-muted);">${dev.manufacturer} • ${dev.model} (${dev.software || 'n/a'})</div>
      </td>
      <td>
        <div style="display:flex; gap:4px; align-items:center;">
          <input class="input mono" type="number" min="1" max="512" value="${dev.address}" style="width:68px;" data-rdm-addr="${dev.uid}" />
          <button class="btn btn-sm" type="button" data-rdm-setaddr="${dev.uid}">Set</button>
        </div>
      </td>
      <td class="mono">
        ${dev.footprint}ch • Mode
        <input class="input mono" type="number" min="1" max="${dev.personalityCount || 1}" value="${dev.personality || 1}" style="width:52px;" data-rdm-pers="${dev.uid}" />
        /${dev.personalityCount || 1}
      </td>
      <td class="mono" style="font-size:11.5px; color:var(--text-muted);">
        ${dev.tempC != null ? `${dev.tempC}°C` : '—'} • ${dev.deviceHours != null ? `${dev.deviceHours}h` : '—'}
      </td>
      <td>
        <div class="toolbar-row">
          <button class="btn btn-sm ${dev.identify ? 'btn-primary' : ''}" type="button" data-rdm-id="${dev.uid}">
            ${dev.identify ? 'Identifying' : 'Identify'}
          </button>
          <button class="btn btn-sm btn-emerald" type="button" data-rdm-patch="${dev.uid}">Patch</button>
        </div>
      </td>
    `;

    tr.querySelector(`[data-rdm-id="${dev.uid}"]`).addEventListener('click', () => {
      dev.identify = !dev.identify;
      sendControlJson({ type: 'rdmIdentify', uid: dev.uid, state: dev.identify });
      renderRdmTable();
      showToast(`${dev.identify ? 'Blinking' : 'Stopped'} Identify on ${dev.uid}`);
    });

    tr.querySelector(`[data-rdm-setaddr="${dev.uid}"]`).addEventListener('click', () => {
      const inp = tr.querySelector(`[data-rdm-addr="${dev.uid}"]`);
      const addr = Math.max(1, Math.min(512, Number(inp.value) || 1));
      dev.address = addr;
      sendControlJson({ type: 'rdmSetAddress', uid: dev.uid, address: addr });
      showToast(`RDM SET_DMX_START_ADDRESS ${dev.uid} -> ${addr}`);
    });

    tr.querySelector(`[data-rdm-pers="${dev.uid}"]`).addEventListener('change', (e) => {
      const pers = Math.max(1, Math.min(dev.personalityCount || 1, Number(e.target.value) || 1));
      dev.personality = pers;
      sendControlJson({ type: 'rdmSetPersonality', uid: dev.uid, personality: pers });
      showToast(`RDM SET_DMX_PERSONALITY ${dev.uid} -> Mode ${pers}`);
    });

    tr.querySelector(`[data-rdm-patch="${dev.uid}"]`).addEventListener('click', () => {
      const profileId = dev.profileId || 'led-par-rgbw-7ch';
      state.fixtures.push({
        id: `fx-rdm-${Date.now()}`,
        profileId,
        name: dev.label || dev.model,
        address: dev.address,
      });
      renderFixtureList();
      renderFaderBank();
      showToast(`Imported ${dev.label || dev.model} (@${dev.address}) into Fixtures`);
    });

    tbody.appendChild(tr);
  }
}

function initAnalyzerUi() {
  $('btnToggleRx').addEventListener('click', () => {
    state.rxRunning = !state.rxRunning;
    $('btnToggleRx').textContent = state.rxRunning ? 'Stop RX Sniffer' : 'Start RX Sniffer';
    sendControlJson({ type: 'setMode', mode: state.rxRunning ? 'rx' : 'tx' });
    if (!state.rxRunning) {
      state.rxStats.active = false;
      state.rxStats.fps = 0;
      renderAnalyzer();
    }
  });

  $('btnResetFlicker').addEventListener('click', () => {
    state.rxMin.fill(255);
    state.rxMax.fill(0);
    renderAnalyzer();
    showToast('Flicker Finder baseline cleared');
  });

  $('btnRdmDiscover').addEventListener('click', () => {
    $('rdmStatusText').textContent = 'Scanning ANSI E1.20 RDM binary tree…';
    if (state.transport.type === 'demo') {
      setTimeout(() => {
        state.rdmDevices = DEMO_RDM_DEVICES.map((d) => ({ ...d }));
        $('rdmStatusText').textContent = `Discovered ${state.rdmDevices.length} RDM responders (Demo Rig)`;
        renderRdmTable();
        showToast(`Discovered ${state.rdmDevices.length} RDM fixtures`);
      }, 450);
    } else {
      sendControlJson({ type: 'rdmDiscover' });
    }
  });

  renderAnalyzer();
}

// =============================================================================
// Tab 4: Utility Calculators (DIP Switch, Power/Load, Beam Photometrics)
// =============================================================================
function initCalculators() {
  // 1. DMX DIP Switch Calculator
  const dipBank = $('dipBank');
  let dipAddr = 17;
  let dipMode10 = true;

  function renderDip() {
    dipBank.innerHTML = '';
    const bits = [];
    for (let i = 0; i < 10; i++) {
      const bitVal = i < 9 ? (1 << i) : 0;
      const isOn = i < 9 ? ((dipAddr & bitVal) !== 0) : dipMode10;
      if (i < 9 && isOn) bits.push(bitVal);

      const unit = document.createElement('div');
      unit.className = 'dip-unit';
      unit.innerHTML = `
        <div class="dip-num">${i + 1}</div>
        <div class="dip-slot ${isOn ? 'on' : ''}" role="switch" aria-checked="${isOn}">
          <div class="dip-knob"></div>
        </div>
        <div class="dip-bit">${i < 9 ? bitVal : 'DMX'}</div>
      `;
      unit.querySelector('.dip-slot').addEventListener('click', () => {
        if (i < 9) {
          dipAddr = dipAddr ^ bitVal;
          if (dipAddr < 1) dipAddr = 1;
          if (dipAddr > 512) dipAddr = 512;
          $('dipAddrInput').value = String(dipAddr);
        } else {
          dipMode10 = !dipMode10;
        }
        renderDip();
      });
      dipBank.appendChild(unit);
    }

    const binStr = dipAddr.toString(2).padStart(9, '0');
    $('dipBinaryReadout').textContent = `Binary: ${binStr} (${bits.join(' + ') || 0} = ${dipAddr}) • Pin 10 DMX: ${dipMode10 ? 'ON' : 'OFF'}`;
  }

  $('dipAddrInput').addEventListener('input', (e) => {
    dipAddr = Math.max(1, Math.min(512, Number(e.target.value) || 1));
    renderDip();
  });
  $('btnDipNext').addEventListener('click', () => {
    const step = Math.max(1, Number($('dipStepInput').value) || 1);
    dipAddr = Math.min(512, dipAddr + step);
    $('dipAddrInput').value = String(dipAddr);
    renderDip();
  });
  $('btnDipPrev').addEventListener('click', () => {
    const step = Math.max(1, Number($('dipStepInput').value) || 1);
    dipAddr = Math.max(1, dipAddr - step);
    $('dipAddrInput').value = String(dipAddr);
    renderDip();
  });
  renderDip();

  // 2. Power & Load Calculator
  function calcPower() {
    const v = Number($('pwrVolts').value) || 230;
    const w = Number($('pwrWatts').value) || 0;
    const qty = Number($('pwrQty').value) || 1;
    const pf = Math.max(0.1, Math.min(1, Number($('pwrPf').value) || 0.95));
    const breaker = Number($('pwrBreaker').value) || 16;

    const totalW = w * qty;
    const amps = totalW / (v * pf);
    const safeLimit = breaker * 0.8;
    const maxFixtures = w > 0 ? Math.floor((safeLimit * v * pf) / w) : 0;

    $('resWatts').textContent = `${totalW.toLocaleString()} W`;
    $('resAmps').textContent = `${amps.toFixed(2)} A`;
    $('resLimit').textContent = `${safeLimit.toFixed(1)} A`;
    $('resAmps').style.color = amps > breaker ? '#ef4444' : (amps > safeLimit ? '#f59e0b' : '#10b981');
    $('resPwrAdvice').textContent = amps > safeLimit
      ? `Warning: Exceeds 80% continuous load (${safeLimit.toFixed(1)} A). Max recommended on ${breaker}A circuit: ${maxFixtures} fixtures.`
      : `Safe continuous load (${((amps / breaker) * 100).toFixed(0)}% of ${breaker}A breaker). Up to ${maxFixtures} fixtures per circuit.`;
  }
  ['pwrVolts', 'pwrWatts', 'pwrQty', 'pwrPf', 'pwrBreaker'].forEach((id) => $(id).addEventListener('input', calcPower));
  calcPower();

  // 3. Beam / Photometrics Calculator
  function calcBeam() {
    const dist = Math.max(0.5, Number($('beamDist').value) || 8);
    const beamDeg = Math.max(1, Math.min(160, Number($('beamAngle').value) || 26));
    const fieldDeg = Math.max(beamDeg, Math.min(170, Number($('beamField').value) || 36));
    const cd = Math.max(1, Number($('beamCd').value) || 85000);

    const beamDia = 2 * dist * Math.tan(((beamDeg / 2) * Math.PI) / 180);
    const fieldDia = 2 * dist * Math.tan(((fieldDeg / 2) * Math.PI) / 180);
    const lux = cd / (dist * dist);
    const fc = lux / 10.7639;

    $('resBeamDia').textContent = `${beamDia.toFixed(2)} m`;
    $('resLux').textContent = `${Math.round(lux).toLocaleString()} lx`;
    $('resFc').textContent = `${Math.round(fc).toLocaleString()} fc`;

    const beamHalfPx = Math.min(44, Math.max(8, (beamDia / Math.max(beamDia, fieldDia)) * 38));
    const fieldHalfPx = Math.min(48, Math.max(beamHalfPx + 4, 44));
    $('beamSvg').innerHTML = `
      <polygon points="28,55 310,${55 - fieldHalfPx} 310,${55 + fieldHalfPx}" fill="rgba(245,158,11,0.12)" stroke="rgba(245,158,11,0.35)" />
      <polygon points="28,55 310,${55 - beamHalfPx} 310,${55 + beamHalfPx}" fill="rgba(245,158,11,0.28)" stroke="#f59e0b" />
      <rect x="14" y="47" width="16" height="16" rx="3" fill="#9ca3af" />
      <line x1="310" y1="8" x2="310" y2="102" stroke="#3d4659" stroke-dasharray="3,3" />
      <text x="165" y="102" fill="#96a0b5" font-size="11" font-family="monospace" text-anchor="middle">Throw ${dist.toFixed(1)} m</text>
      <text x="316" y="52" fill="#f59e0b" font-size="11" font-family="monospace">Ø ${beamDia.toFixed(2)}m</text>
      <text x="316" y="68" fill="#96a0b5" font-size="10" font-family="monospace">F ${fieldDia.toFixed(2)}m</text>
    `;
  }
  ['beamDist', 'beamAngle', 'beamCd', 'beamField'].forEach((id) => $(id).addEventListener('input', calcBeam));
  calcBeam();
}

// =============================================================================
// Periodic Animation Loop (Chase Engine + Demo RX Simulator)
// =============================================================================
function refreshLiveViews() {
  updateFaderBankValues();
  renderUniverseGrid();
  renderFixtureList();
  updateInspectorLiveReadouts();
}

function startEngineTick() {
  let lastMs = performance.now();
  setInterval(() => {
    const now = performance.now();
    const dt = (now - lastMs) / 1000;
    lastMs = now;

    // 1. Built-in Chase / Test Pattern Generator
    if (state.chaseMode !== 'off') {
      const beatsPerSec = state.chaseBpm / 60;
      state.chasePhase += dt * beatsPerSec;
      const start = state.bankIndex * 16 + 1;

      if (state.chaseMode === 'step') {
        const activeIdx = Math.floor(state.chasePhase) % 16;
        for (let i = 0; i < 16; i++) {
          setDmxChannel(start + i, i === activeIdx ? 255 : 0, true);
        }
        scheduleHardwareSync(start, 16);
      } else if (state.chaseMode === 'sine') {
        for (let i = 0; i < 16; i++) {
          const w = Math.sin(state.chasePhase * 2.2 - i * 0.45);
          setDmxChannel(start + i, Math.round(((w + 1) / 2) * 255), true);
        }
        scheduleHardwareSync(start, 16);
      } else if (state.chaseMode === 'rainbow') {
        for (let f = 0; f < 4; f++) {
          const hue = ((state.chasePhase * 45 + f * 70) % 360) * (Math.PI / 180);
          const r = Math.round((Math.sin(hue) * 0.5 + 0.5) * 255);
          const g = Math.round((Math.sin(hue + 2.094) * 0.5 + 0.5) * 255);
          const b = Math.round((Math.sin(hue + 4.188) * 0.5 + 0.5) * 255);
          setDmxChannel(1 + f * 3, r, true);
          setDmxChannel(2 + f * 3, g, true);
          setDmxChannel(3 + f * 3, b, true);
        }
        scheduleHardwareSync(1, 12);
      } else if (state.chaseMode === 'flicker') {
        const toggle = Math.floor(state.chasePhase * 8) % 2 === 0 ? 255 : 0;
        setDmxChannel(start, toggle, true);
        scheduleHardwareSync(start, 1);
      }
    }

    // 2. Demo DMX RX Signal Simulator (when in Demo mode and RX sniffer active)
    if (state.rxRunning && state.transport.type === 'demo') {
      const levels = Array.from(getEffectiveUniverse());
      // Inject realistic subtle DMX console activity + 1 intentional flickering channel (Ch 12) for testing
      levels[11] = Math.round(128 + Math.sin(now / 180) * 60);
      handleIncomingTelemetry({
        type: 'rxStats',
        active: true,
        fps: 43.9 + (Math.random() * 0.2 - 0.1),
        slots: 512,
        startCode: 0,
        breakUs: 176,
        mabUs: 12,
        errors: 0,
        levels,
      });
    }
  }, 50);
}

// =============================================================================
// Global Navigation, Topbar & Boot
// =============================================================================
function initGlobalUi() {
  // Tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // Blackout
  $('btnBlackout').addEventListener('click', () => {
    state.blackout = !state.blackout;
    $('btnBlackout').classList.toggle('active', state.blackout);
    sendControlJson({ type: 'blackout', enabled: state.blackout });
    scheduleHardwareSync(1, 512);
  });

  // Flashlight LED
  $('btnTorch').addEventListener('click', () => {
    state.torch = !state.torch;
    $('btnTorch').textContent = state.torch ? 'Torch ON' : 'Torch OFF';
    $('btnTorch').classList.toggle('btn-primary', state.torch);
    sendControlJson({ type: 'torch', enabled: state.torch });
  });

  // BLE Eco Mode (disables Wi-Fi radio for 12-15h pocket battery runtime)
  $('btnEcoMode').addEventListener('click', () => {
    state.wifiOn = !state.wifiOn;
    $('btnEcoMode').textContent = state.wifiOn ? 'Wi-Fi ON' : 'BLE ECO';
    $('btnEcoMode').classList.toggle('btn-emerald', !state.wifiOn);
    sendControlJson({ type: 'wifi', enabled: state.wifiOn });
    showToast(state.wifiOn ? 'Wi-Fi AP enabled' : 'BLE Eco Mode: Wi-Fi off (~3x battery life)');
  });

  // Find Me piezo buzzer alarm
  $('btnFindMe').addEventListener('click', () => {
    sendControlJson({ type: 'beep' });
    showToast('Sent Find Me buzzer alarm to dongle');
  });

  // Hardware Connect Modal
  $('btnConnectModal').addEventListener('click', () => $('connectModal').classList.add('open'));
  $('btnCloseConnect').addEventListener('click', () => $('connectModal').classList.remove('open'));
  $('connectModal').addEventListener('click', (e) => {
    if (e.target === $('connectModal')) $('connectModal').classList.remove('open');
  });

  $('btnConnBle').addEventListener('click', connectBle);
  $('btnConnWs').addEventListener('click', connectWebSocket);
  $('btnConnSerial').addEventListener('click', connectSerial);
  $('btnConnDemo').addEventListener('click', async () => {
    await disconnectHardware();
    $('connectModal').classList.remove('open');
    showToast('Switched to built-in Demo Rig');
  });

  // Auto-detect if served directly from ESP32 AP or local bridge
  if (location.protocol === 'http:' && location.host) {
    $('wsUrlInput').value = `ws://${location.host}/ws`;
  }
}

// Boot Sequence
initGlobalUi();
initControllerUi();
initFixturesUi();
initAnalyzerUi();
initCalculators();

// Seed default fixture levels into universe
state.fixtures.forEach((fx) => applyFixtureDefaults(fx));
renderFaderBank();
renderUniverseGrid();
renderFixtureList();
renderFixtureInspector();
startEngineTick();
