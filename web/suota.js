export const SUOTA = 0xfef5;
export const DEVICE_INFO = 0x180a;
export const CLOCK_SERVICE = 'b8d0ccb0-3d7f-4e14-9a6b-2f3d4a5c6e70';
export const STOCK_CLOCK_SERVICE = 'ebe0ccb0-7a0a-4b0c-8a1a-6ff2997da3a6';

const UUID = {
  memory: '8082caa8-41a6-4021-91c6-56f9b954cc34',
  gpio: '724249f0-5ec3-4b5f-8804-42345af08651',
  info: '6c53db25-47a1-45fe-a022-7c92fb334fd4',
  length: '9d84b9a3-000c-49d8-9183-855b673fda31',
  data: '457871e8-d516-4ca1-9116-57d0b17b9cb2',
  status: '5f78df94-798c-46f5-990a-b3eb6a065c88',
};

const BLOCK_SIZE = 240;
const TIMEOUT = 25000;

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function validateImage(image) {
  if (image.length < 64 || image.length > 100000 ||
      image[0] !== 0x70 || image[1] !== 0x51) {
    throw new Error('Invalid Dialog SUOTA image.');
  }
  const header = new DataView(image.buffer, image.byteOffset, image.byteLength);
  if (header.getUint32(4, true) !== image.length - 64 ||
      header.getUint32(8, true) !== crc32(image.subarray(64))) {
    throw new Error('Firmware length or CRC does not match its header.');
  }
}

export function prepareImage(image, timestamp = Math.floor(Date.now() / 1000)) {
  validateImage(image);
  const packet = new Uint8Array(image.length + 1);
  packet.set(image);

  // The stock updater rejects a version/timestamp already present in a flash
  // bank. Refresh the SUOTA header timestamp for reinstalls and stock rollback.
  // The original firmware payload and its CRC remain unchanged.
  const header = new DataView(packet.buffer);
  if (timestamp === header.getUint32(28, true)) timestamp++;
  header.setUint32(28, timestamp, true);
  packet[image.length] = packet.subarray(0, image.length)
    .reduce((checksum, byte) => checksum ^ byte, 0);
  return packet;
}

export async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function le(value, size) {
  const result = new Uint8Array(size);
  for (let index = 0; index < size; index++) result[index] = value >>> (index * 8);
  return result;
}

export function timeout(promise, description, ms = TIMEOUT) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(description + ' timed out.')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function readString(service, uuid) {
  const characteristic = await timeout(service.getCharacteristic(uuid), 'Device information');
  const value = await timeout(characteristic.readValue(), 'Device information');
  return new TextDecoder().decode(value).replace(/\0+$/, '').trim();
}

export async function identify(server) {
  const service = await timeout(server.getPrimaryService(DEVICE_INFO), 'Device information');
  const model = await readString(service, 0x2a24);
  const hardware = await readString(service, 0x2a27);
  const firmware = await readString(service, 0x2a26);
  if (model !== 'LYWSD02' || hardware !== 'F2_WF' || firmware !== '1.1.2_0097') {
    throw new Error('Unsupported device: ' + [model, hardware, firmware].join(' / '));
  }
  return { model, hardware, firmware };
}

async function write(characteristic, bytes) {
  return timeout(characteristic.writeValueWithResponse(bytes), 'Bluetooth write');
}

/**
 * This stock receiver expects each patch write to match its configured block
 * length. Install the status listener before writing to avoid losing early
 * acknowledgements; advance only after both the write and status succeed.
 */
class Status {
  constructor(characteristic) {
    this.characteristic = characteristic;
    this.pending = null;
    this.error = null;
    this.listener = event => {
      const value = event.target.value;
      if (!this.pending) {
        this.error = new Error('Unexpected SUOTA status notification.');
        return;
      }
      const { expected, resolve, reject } = this.pending;
      this.pending = null;
      if (value.byteLength !== 1 || value.getUint8(0) !== expected) {
        const code = value.byteLength ? '0x' + value.getUint8(0).toString(16) : 'empty';
        reject(new Error('SUOTA rejected the operation (' + code + ').'));
      } else {
        resolve();
      }
    };
    characteristic.addEventListener('characteristicvaluechanged', this.listener);
  }

  async start() {
    await timeout(this.characteristic.startNotifications(), 'Status subscription');
  }

  async expect(expected, operation) {
    if (this.error) throw this.error;
    if (this.pending) throw new Error('Another SUOTA operation is pending.');
    const acknowledgement = new Promise((resolve, reject) => {
      this.pending = { expected, resolve, reject };
    });
    try {
      await Promise.all([
        timeout(acknowledgement, 'SUOTA acknowledgement', 45000),
        operation(),
      ]);
      if (this.error) throw this.error;
    } finally {
      this.pending = null;
    }
  }

  close() {
    this.characteristic.removeEventListener('characteristicvaluechanged', this.listener);
  }
}

async function reboot(server, characteristic) {
  let resolveDisconnect;
  const disconnected = new Promise(resolve => { resolveDisconnect = resolve; });
  server.device.addEventListener('gattserverdisconnected', resolveDisconnect, { once: true });
  try {
    let writeError;
    try {
      await write(characteristic, le(0xfd000000, 4));
    } catch (error) {
      writeError = error;
    }
    if (!server.connected) return true;
    try {
      await timeout(disconnected, 'Clock restart', 8000);
      return true;
    } catch {
      if (writeError) throw writeError;
      return false;
    }
  } finally {
    server.device.removeEventListener('gattserverdisconnected', resolveDisconnect);
  }
}

export async function flash(server, packet, progress, onCommit) {
  const service = await timeout(server.getPrimaryService(SUOTA), 'SUOTA service');
  const chars = {};
  for (const [name, uuid] of Object.entries(UUID)) {
    chars[name] = await timeout(service.getCharacteristic(uuid), 'SUOTA characteristic');
  }
  for (const name of ['memory', 'gpio', 'length', 'data']) {
    if (!chars[name].properties.write) throw new Error('Required GATT write property is absent.');
  }
  const status = new Status(chars.status);
  try {
    await status.start();
    await status.expect(0x10, () => write(chars.memory, le(0x13000000, 4)));
    await write(chars.gpio, le(0x05060300, 4));

    let configured = 0;
    for (let offset = 0; offset < packet.length;) {
      const size = Math.min(BLOCK_SIZE, packet.length - offset);
      if (configured !== size) {
        await write(chars.length, le(size, 2));
        configured = size;
      }
      await status.expect(0x02, () => write(chars.data, packet.subarray(offset, offset + size)));
      offset += size;
      progress(offset, packet.length);
    }

    const info = await timeout(chars.info.readValue(), 'Transferred byte count');
    if (info.byteLength === 4) {
      const size = info.getUint32(0, true);
      if (size !== packet.length - 1 && size !== packet.length) {
        throw new Error('Device-reported byte count does not match.');
      }
    } else if (info.byteLength !== 0) {
      throw new Error('Unexpected SUOTA memory info.');
    }

    await status.expect(0x02, () => write(chars.memory, le(0xfe000000, 4)));
    onCommit();
    // Chrome can report the reboot write as a GATT error before the
    // disconnection event is delivered. Allow that event to settle.
    return await reboot(server, chars.memory);
  } finally {
    status.close();
  }
}
