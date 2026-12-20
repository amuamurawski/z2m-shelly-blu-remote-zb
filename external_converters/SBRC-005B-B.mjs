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

const baseActions = ['on','off','toggle','brightness_step_up','brightness_step_down','brightness_move_up','brightness_move_down','brightness_stop','brightness_move_to_level'];
const actions = baseActions.flatMap((a) => [a, ...[1,2,3,4].map((ch) => `${a}_${ch}`)]);

export default {
    zigbeeModel: ['BLU Remote Control ZB'],
    fingerprint: [{modelID: 'BLU Remote Control ZB', manufacturerName: 'Shelly'}],
    model: 'SBRC-005B-B',
    vendor: 'Shelly',
    description: 'BLU Remote Control ZB (FW 1.2.13+ manufacturer-specific commands)',
    extend: [m.battery({percentageReporting: false}), m.identify(), m.commandsOnOff(), m.commandsLevelCtrl()],
    fromZigbee: [fzShellyOnOffRaw, fzShellyLevelRaw],
    exposes: [
        e.action(actions),
        e.numeric('action_channel', ea.STATE).withValueMin(1).withValueMax(4).withDescription('Active remote channel (1-4)'),
        e.numeric('action_step_size', ea.STATE),
        e.numeric('action_rate', ea.STATE),
        e.numeric('action_level', ea.STATE),
        e.numeric('action_transition_time', ea.STATE).withUnit('s'),
    ],
};
