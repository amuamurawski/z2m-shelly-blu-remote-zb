# Shelly BLU Remote Control ZB (SBRC-005B-B) – Zigbee2MQTT external converter

External converter for Shelly **FW 1.2.13+**, which sends **manufacturer-specific** commands
(mfg code `0x1490`). The built-in `SBRC-005B-B` definition no longer publishes any `action`.

Upstream issue: https://github.com/Koenkk/zigbee2mqtt/issues/33662

## Layout

```
external_converters/
  SBRC-005B-B.mjs   # current version: copy to <z2m data>/external_converters/ and restart Z2M
old/
  SBRC-005B-B.mjs   # first version (as posted in the issue): action decoding only, no config attributes
```

Use **only one** of the two files in Z2M's `external_converters/` folder. Both define the same device
(same `fingerprint`), so loading both makes them override each other.

## Firmware compatibility

| Firmware        | Buttons / wheel                                                   | Config attributes (`group_channel_N`, `custom_commands`) |
|-----------------|-------------------------------------------------------------------|----------------------------------------------------------|
| 0.0.1 / 1.2.12  | Same as the built-in definition: `on`, `off`, `brightness_step_*` + `action_group` (1–4 = channel), no `_N` suffix | Not supported. Reading or writing logs an error and has no effect |
| 1.2.13          | `on_N`, `off_N`, `brightness_step_*_N` + `action_channel`          | Readable/writable, but the group mapping is ignored (everything goes to group 0) |
| 1.2.14+         | Same as 1.2.13                                                     | Fully working                                            |

The converter never reads these attributes on its own. Old firmware only logs an error if someone clicks refresh or set.

## Frame format (reverse-engineered)

```
genOnOff:     05 90 14 <seq> 80|81|82 <channel>
genLevelCtrl: 05 90 14 <seq> <std_cmd | 0x80> <standard payload...> <channel>

05      = frame control: cluster-specific, manufacturer-specific, client→server
90 14   = manufacturer code 0x1490 (Shelly)
0x80    = off, 0x81 = on, 0x82 = toggle
0x86    = step_with_on_off (0x06 | 0x80): [mode, stepSize, transitionTime(LE16), channel]
channel = 0..3 → remote channel 1..4
```

Each frame is sent twice with the same seq, so the converter drops the second one by seq.

## Status

- Tested: `on_N`, `off_N`, `brightness_step_up_N`, `brightness_step_down_N` (N = 1–4), battery, identify.
  Also confirmed by another user (mindstormer7) in the issue.
- Not tested: `toggle`, `move` / `stop` / `move_to_level`. These are decoded by analogy only.

## Notes

- `fingerprint` is required so this definition wins over the built-in one after restart.
- The binding table is tiny (factory binds to groups 1–4), so a coordinator bind fails with `TABLE_FULL`.
  That is why `m.battery({percentageReporting: false})` is used.
- Sleepy end device: configure/bind only succeeds while the wheel is being rotated.
- The IEEE address changes after the FW update (placeholder → real EUI-64), so re-pair after updating.

## Configuration attributes (experimental)

The remote has 5 custom attributes in the Basic cluster
([Shelly docs](https://shelly-api-docs.shelly.cloud/docs-ble/Devices/BLU_ZB/blu_remote/#zigbee-custom-commands-and-attributes)).
They are exposed as config entities:

| Z2M property       | Attribute | Type   | Meaning                                              |
|--------------------|-----------|--------|------------------------------------------------------|
| `group_channel_1`  | `0x8000`  | uint16 | Zigbee group the remote sends to on channel 1        |
| `group_channel_2`  | `0x8001`  | uint16 | … channel 2                                          |
| `group_channel_3`  | `0x8002`  | uint16 | … channel 3                                          |
| `group_channel_4`  | `0x8003`  | uint16 | … channel 4                                          |
| `custom_commands`  | `0x8004`  | uint8  | `ON`: manufacturer-specific commands (decoded into `action_N`), no group-cast. `OFF`: standard group-cast commands to the groups above |

- Set or read them from the device's Exposes page, or over MQTT, e.g.
  `zigbee2mqtt/<remote>/set {"group_channel_1": 101}` and `zigbee2mqtt/<remote>/get {"custom_commands": ""}`.
- **Keep rotating the wheel while you set or read a value.** The remote is a sleepy end device.
- The group mapping only works from **FW 1.2.14**. On 1.2.13 the remote sends every group-cast to group 0
  (reported by ruifung in the issue).
- `0x8004` is uint8. The Shelly docs once listed it as uint16.
- The docs don't say whether the attributes need manufacturer code `0x1490`. The converter tries without it
  first and falls back to `0x1490` on error. Whichever works is stored in the device meta and tried first next time.
