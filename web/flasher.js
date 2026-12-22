import { SUOTA, DEVICE_INFO, CLOCK_SERVICE, STOCK_CLOCK_SERVICE,
         validateImage, prepareImage, sha256, timeout, identify, flash } from './suota.js';

const ui = Object.fromEntries(
  ['version', 'release', 'connect', 'disconnect', 'device', 'percent', 'progress', 'status', 'flash']
    .map(id => [id, document.getElementById(id)])
);
const options = [...document.querySelectorAll('input[name="firmware"]')];
const STOCK_HASH = '674401d81d98481353b3bf2f192dcc08fa778648e3b7970953e5cc159b2043d0';

let latest;
let device;
let server;
let supported = false;
let busy = false;
let ready = false;
let generation = 0;
let image;

function message(text, error = false) {
  ui.status.textContent = text;
  ui.status.dataset.error = String(error);
}

function refreshControls() {
  ui.connect.disabled = busy || !supported || !image || Boolean(server?.connected);
  ui.disconnect.disabled = busy || !server?.connected;
  ui.flash.disabled = busy || !image || !ready || !server?.connected;
  for (const option of options) option.disabled = busy;
}

function progress(done, total) {
  const percent = Math.floor(done * 100 / total);
  ui.percent.textContent = percent + '%';
  ui.progress.value = percent;
}

function disconnected() {
  ready = false;
  if (!busy) {
    ui.device.textContent = 'No clock connected';
    message('Clock disconnected.');
    refreshControls();
  }
}

async function loadImage() {
  const id = ++generation;
  image = null;
  refreshControls();
  const stock = options.find(option => option.checked).value === 'stock';
  ui.flash.textContent = stock ? 'Restore stock firmware' : 'Flash BTHome firmware';
  message('Checking firmware…');
  try {
    const expected = stock ? STOCK_HASH : latest?.sha256;
    if (!expected || !/^[a-f0-9]{64}$/.test(expected)) throw new Error('Latest release is unavailable.');
    const path = stock ? 'stock.img' : 'firmware.img?sha256=' + expected;
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error('Firmware download failed (' + response.status + ').');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (await sha256(bytes) !== expected) throw new Error('Firmware SHA-256 verification failed.');
    validateImage(bytes);
    if (id !== generation) return;
    image = { bytes, stock };
    progress(0, bytes.length + 1);
    message(!supported ? 'Firmware verified. Web Bluetooth is unavailable in this browser.'
      : ready ? 'Firmware verified. Ready to flash.' : 'Firmware verified. Connect a clock to continue.');
  } catch (error) {
    if (id === generation) message(error.message, true);
  } finally {
    if (id === generation) refreshControls();
  }
}

async function init() {
  supported = Boolean(navigator.bluetooth && window.isSecureContext);
  try {
    const response = await fetch('latest.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('Latest release is unavailable.');
    latest = await response.json();
    ui.version.textContent = latest.tag;
    if (latest.url.startsWith('https://github.com/ngleanh/LYWSD02-BTHome/releases/')) {
      ui.release.href = latest.url;
    }
  } catch (error) {
    ui.version.textContent = 'Unavailable';
  }
  await loadImage();
}

ui.connect.addEventListener('click', async () => {
  busy = true;
  refreshControls();
  message('Choose your clock in the Bluetooth dialog.');
  try {
    device?.removeEventListener('gattserverdisconnected', disconnected);
    device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'LYWSD02' }, { namePrefix: 'F2-B' }, { services: [SUOTA] }],
      optionalServices: [SUOTA, DEVICE_INFO, CLOCK_SERVICE, STOCK_CLOCK_SERVICE],
    });
    device.addEventListener('gattserverdisconnected', disconnected);
    message('Connecting and checking hardware…');
    server = await timeout(device.gatt.connect(), 'Bluetooth connection', 90000);
    const info = await identify(server);
    await timeout(server.getPrimaryService(SUOTA), 'SUOTA service');
    ready = true;
    ui.device.textContent = [info.model, info.hardware, info.firmware].join(' · ');
    message('Compatible clock connected. Ready to flash.');
  } catch (error) {
    ready = false;
    if (device?.gatt.connected) device.gatt.disconnect();
    ui.device.textContent = 'No clock connected';
    message(error.message, true);
  } finally {
    busy = false;
    refreshControls();
  }
});

ui.disconnect.addEventListener('click', () => {
  if (device?.gatt.connected) device.gatt.disconnect();
});

for (const option of options) option.addEventListener('change', loadImage);

ui.flash.addEventListener('click', async () => {
  if (!ready || !image || !server?.connected || busy) return;
  const selected = image;
  busy = true;
  refreshControls();
  let committed = false;
  message('Starting OTA update…');
  const keepOpen = event => {
    event.preventDefault();
    event.returnValue = '';
  };
  window.addEventListener('beforeunload', keepOpen);
  let wakeLock;
  try {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
    const rebooted = await flash(server, prepareImage(selected.bytes), (done, total) => {
      progress(done, total);
      message('Transferring firmware · ' + done.toLocaleString() + ' / ' + total.toLocaleString() + ' bytes');
    }, () => {
      committed = true;
      message('Image committed. Restarting clock…');
    });
    message(rebooted ? 'Update committed. Clock disconnected for reboot; allow a few seconds before reconnecting.'
      : 'Update committed. Reboot requested; reconnect after the clock restarts.');
  } catch (error) {
    message(committed ? 'Image committed, but reboot could not be confirmed: ' + error.message
                      : 'Update interrupted: ' + error.message + ' Reconnect and retry.', true);
  } finally {
    device?.removeEventListener('gattserverdisconnected', disconnected);
    if (device?.gatt.connected) device.gatt.disconnect();
    ready = false;
    busy = false;
    ui.device.textContent = 'No clock connected';
    window.removeEventListener('beforeunload', keepOpen);
    if (wakeLock) await wakeLock.release().catch(() => {});
    refreshControls();
  }
});

init();
