import * as m from 'zigbee-herdsman-converters/lib/modernExtend';
import * as exposes from 'zigbee-herdsman-converters/lib/exposes';

const e = exposes.presets;
const ea = exposes.access;
const SHELLY_MFG = 0x1490;

const lastSeq = new Map();
function isDuplicate(msg, seq) {
    const key = msg.device.ieeeAddr;
    if (lastSeq.get(key) === seq) return true;
    lastSeq.set(key, seq);
    return false;
}

function parseRaw(buf) {
    const fc = buf[0];
    let i = 1;
    let mfg = null;
    if (fc & 0x04) { mfg = buf.readUInt16LE(1); i = 3; }
    return {fc, mfg, seq: buf[i], cmd: buf[i + 1], payload: buf.subarray(i + 2)};
}

const withChannel = (action, channel) => (channel ? `${action}_${channel}` : action);

const fzShellyOnOffRaw = {
    cluster: 'genOnOff',
    type: 'raw',
    convert: (model, msg) => {
        const {mfg, seq, cmd, payload} = parseRaw(msg.data);
        if (mfg !== SHELLY_MFG || isDuplicate(msg, seq)) return;
        const base = {0x80: 'off', 0x81: 'on', 0x82: 'toggle'}[cmd];
        if (!base) return;
        const channel = payload.length >= 1 ? payload[0] + 1 : undefined;
        return {action: withChannel(base, channel), action_channel: channel};
    },
};

const fzShellyLevelRaw = {
    cluster: 'genLevelCtrl',
    type: 'raw',
    convert: (model, msg) => {
        const {mfg, seq, cmd, payload} = parseRaw(msg.data);
        if (mfg !== SHELLY_MFG || isDuplicate(msg, seq)) return;
        const std = cmd & 0x7f;
        const channel = payload.length ? payload[payload.length - 1] + 1 : undefined;
        let r;
        switch (std) {
            case 0x00: case 0x04:
                r = {action: 'brightness_move_to_level', action_level: payload[0], action_transition_time: payload.readUInt16LE(1) / 10}; break;
            case 0x01: case 0x05:
                r = {action: payload[0] === 0 ? 'brightness_move_up' : 'brightness_move_down', action_rate: payload[1]}; break;
            case 0x02: case 0x06:
                r = {action: payload[0] === 0 ? 'brightness_step_up' : 'brightness_step_down', action_step_size: payload[1], action_transition_time: payload.readUInt16LE(2) / 10}; break;
            case 0x03: case 0x07:
                r = {action: 'brightness_stop'}; break;
            default: return;
        }
        r.action = withChannel(r.action, channel);
        r.action_channel = channel;
        return r;
    },
};

// --- Custom configuration attributes (genBasic) ---------------------------------------
// https://shelly-api-docs.shelly.cloud/docs-ble/Devices/BLU_ZB/blu_remote/#zigbee-custom-commands-and-attributes
// 0x8000..0x8003 = group address used for channel 0..3 (uint16)
// 0x8004         = enable custom (manufacturer-specific) commands (uint8; docs once said uint16)
// The docs don't say whether these need manufacturer code 0x1490, so we try without it first,
// fall back to 0x1490 on error, and remember what worked in device.meta.
// Group mapping is only honoured from FW 1.2.14 (1.2.13 sends every group-cast to group 0).
const UINT8 = 0x20;
const UINT16 = 0x21;
const CUSTOM_ATTRS = {
    group_channel_1: {ID: 0x8000, type: UINT16},
    group_channel_2: {ID: 0x8001, type: UINT16},
    group_channel_3: {ID: 0x8002, type: UINT16},
    group_channel_4: {ID: 0x8003, type: UINT16},
    custom_commands: {ID: 0x8004, type: UINT8},
};
const META_KEY = 'shellyAttrManufacturerCode';

async function withMfgFallback(meta, fn) {
    const device = meta.device;
    const known = device?.meta?.[META_KEY];
    const order = known === SHELLY_MFG ? [SHELLY_MFG, null] : [null, SHELLY_MFG];
    let lastError;
    for (const code of order) {
        try {
            const result = await fn(code === null ? {} : {manufacturerCode: code});
            if (device && device.meta?.[META_KEY] !== code) {
                device.meta[META_KEY] = code;
                device.save();
            }
            return result;
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

const fzShellyCustomAttrs = {
    cluster: 'genBasic',
    type: ['attributeReport', 'readResponse'],
    convert: (model, msg) => {
        const result = {};
        for (const [key, {ID}] of Object.entries(CUSTOM_ATTRS)) {
            if (!(ID in msg.data)) continue;
            const value = msg.data[ID];
            result[key] = key === 'custom_commands' ? (value ? 'ON' : 'OFF') : value;
        }
        return Object.keys(result).length ? result : undefined;
    },
};

const tzShellyCustomAttrs = {
    key: Object.keys(CUSTOM_ATTRS),
    convertSet: async (entity, key, value, meta) => {
        const {ID, type} = CUSTOM_ATTRS[key];
        let raw;
        if (key === 'custom_commands') {
            raw = value === true || String(value).toUpperCase() === 'ON' ? 1 : 0;
        } else {
            raw = Number(value);
            if (!Number.isInteger(raw) || raw < 0 || raw > 0xfff7) {
                throw new Error(`${key}: group id must be an integer 0..65527, got '${value}'`);
            }
        }
        await withMfgFallback(meta, (opts) => entity.write('genBasic', {[ID]: {value: raw, type}}, opts));
        return {state: {[key]: key === 'custom_commands' ? (raw ? 'ON' : 'OFF') : raw}};
    },
    convertGet: async (entity, key, meta) => {
        const {ID} = CUSTOM_ATTRS[key];
        await withMfgFallback(meta, (opts) => entity.read('genBasic', [ID], opts));
    },
};

const baseActions = ['on','off','toggle','brightness_step_up','brightness_step_down','brightness_move_up','brightness_move_down','brightness_stop','brightness_move_to_level'];
const actions = baseActions.flatMap((a) => [a, ...[1,2,3,4].map((ch) => `${a}_${ch}`)]);

export default {
    zigbeeModel: ['BLU Remote Control ZB'],
    fingerprint: [{modelID: 'BLU Remote Control ZB', manufacturerName: 'Shelly'}],
    model: 'SBRC-005B-B',
    vendor: 'Shelly',
    description: 'BLU Remote Control ZB (FW 1.2.13+ manufacturer-specific commands)',
    extend: [m.battery({percentageReporting: false}), m.identify(), m.commandsOnOff(), m.commandsLevelCtrl()],
    fromZigbee: [fzShellyOnOffRaw, fzShellyLevelRaw, fzShellyCustomAttrs],
    toZigbee: [tzShellyCustomAttrs],
    exposes: [
        ...[1, 2, 3, 4].map((ch) =>
            e.numeric(`group_channel_${ch}`, ea.ALL).withValueMin(0).withValueMax(0xfff7)
                .withCategory('config')
                .withDescription(`Zigbee group the remote sends to on channel ${ch} (FW 1.2.14+). Wake the remote (rotate the wheel) while setting/reading.`)),
        e.binary('custom_commands', ea.ALL, 'ON', 'OFF')
            .withCategory('config')
            .withDescription('ON: manufacturer-specific commands with channel byte (decoded into action_N), no group-cast. OFF: standard group-cast commands to the groups above. Wake the remote while setting.'),
        e.action(actions),
        e.numeric('action_channel', ea.STATE).withValueMin(1).withValueMax(4).withDescription('Active remote channel (1-4)'),
        e.numeric('action_group', ea.STATE).withDescription('Group ID of the action (older FW / custom_commands OFF; group 1-4 = channel by default)'),
        e.numeric('action_step_size', ea.STATE),
        e.numeric('action_rate', ea.STATE),
        e.numeric('action_level', ea.STATE),
        e.numeric('action_transition_time', ea.STATE).withUnit('s'),
    ],
};
