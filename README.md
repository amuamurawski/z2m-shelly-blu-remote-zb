# Shelly BLU Remote Control ZB (SBRC-005B-B) – Zigbee2MQTT external converter

External converter for Shelly **FW 1.2.13+**, which sends **manufacturer-specific** commands
(mfg code `0x1490`). The built-in `SBRC-005B-B` definition no longer publishes any `action`.

Upstream issue: https://github.com/Koenkk/zigbee2mqtt/issues/33662

## Layout

```
external_converters/
  SBRC-005B-B.mjs   # copy to <z2m data>/external_converters/ and restart Z2M
```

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

## TODO (from issue comments)

- Expose the 5 custom attributes for group↔channel mapping
  ([Shelly docs](https://shelly-api-docs.shelly.cloud/docs-ble/Devices/BLU_ZB/blu_remote/#zigbee-custom-commands-and-attributes)).
  Per ruifung: the custom-commands attribute is **uint8**, not uint16 as the docs say. FW 1.2.14 fixes
  the remote ignoring these attributes and sending everything to group 0.
