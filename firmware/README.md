# SENTINEL field trackers

GPS trackers carried by officers or mounted in patrol vehicles (proposal §3.2,
Specific Objectives 2 and 7). Each tracker reports its position over 4G LTE using
MQTT over TLS to the broker embedded in the backend, and has an SOS button.

```
firmware/
├── sentinel-tracker/   ESP32 firmware (PlatformIO, Arduino framework)
└── simulator/          Python stand-in that speaks the same protocol — test without hardware
```

## End-to-end path

```
 tracker ──MQTT/TLS :8883──► backend (rw.gov.ims.tracking)
                              ├─ MqttBroker        auth, topic ACL, TLS
                              ├─ TrackerIngest     positions, geofence, SOS → alerts
                              ├─ TrackerMonitor    offline → SIEM, retention
                              └─ TrackingController ◄── web /tracking, operations "Units" tab
```

## Hardware (proposal Table 2)

| Part | Connection | Pins (`include/config.h`) |
|---|---|---|
| ESP32 dev module | — | — |
| GPS, u-blox NEO-6M | UART1, 9600 baud | GPS TX → GPIO4, GPS RX ← GPIO14 |
| 4G LTE, SIMCom SIM7600 or A7670 | UART2, 115200, AT commands | modem TX → GPIO16, modem RX ← GPIO17, PWRKEY ← GPIO18 |
| Li-Po 3.7 V 2000 mAh + TP4056 USB-C charger | power | battery + → 100k/100k divider → GPIO35 |
| SOS button (to GND) | interrupt | GPIO33 — **hold 1 s** to send |
| Power button (to GND) | wake source | GPIO32 — **hold 3 s** to switch off, press to wake |
| Red / yellow / green LEDs (with resistors) | GPIO | GPIO25 / GPIO26 / GPIO27 |

Put a 470–1000 µF capacitor across the modem's supply: it draws 2 A peaks while
transmitting. The power button is a soft switch: holding it tells the platform the
device is being switched off (so it is not reported lost), powers the modem down
and puts the ESP32 into deep sleep. A hard latching switch also works, but then
every switch-off looks like a lost tracker to the platform.

### LEDs

| LED | Meaning |
|---|---|
| green | GPS fix and connected |
| yellow blinking | searching for GPS or the network |
| yellow steady | battery below 20 % |
| red fast blink | SOS being sent |
| red steady | SOS received by the platform |
| red/green alternating | SOS acknowledged by a commander — help is coming |
| red slow blink | modem error |

## Provisioning a tracker

1. On **Live tracking** (`/tracking`), a commander clicks **Register tracker**,
   chooses officer or vehicle, and issues it to an officer of their institution.
2. The dialog shows the device code and secret **once**, as `#define` lines.
3. Copy `sentinel-tracker/include/secrets.h.example` to `secrets.h` (git-ignored),
   paste the lines, set `MQTT_HOST` to the address trackers can reach and
   `MODEM_APN` to the SIM operator's APN, and paste the broker certificate
   (below) into `BROKER_CA_PEM`.
4. `pio run -t upload` (see *Building*).

If a tracker is lost, **Disable** it on its page; if its secret may have leaked,
**New secret** and reflash.

## Broker certificate

The broker only speaks TLS. It reads a PKCS#12 keystore:

| Setting | Default |
|---|---|
| `IMS_MQTT_KEYSTORE` | `backend/config/mqtt-broker.p12` |
| `IMS_MQTT_KEYSTORE_PASSWORD` | in `backend/.env` |
| `IMS_MQTT_TLS_PORT` | 8883 |
| `IMS_MQTT_PUBLIC_HOST` | shown to whoever registers a tracker |

A **development** keystore was generated with a self-signed certificate
(`backend/config/mqtt-broker.crt.pem` is its public half, the one to paste into
the firmware). For a pilot, issue a certificate for the real host name from a CA
the institution controls and replace both files:

```bash
keytool -genkeypair -alias sentinel-mqtt -keyalg EC -groupname secp256r1 -validity 825 \
  -dname "CN=mqtt.sentinel.gov.rw, O=Sentinel, C=RW" -ext "SAN=dns:mqtt.sentinel.gov.rw" \
  -keystore backend/config/mqtt-broker.p12 -storetype PKCS12
keytool -exportcert -rfc -alias sentinel-mqtt -keystore backend/config/mqtt-broker.p12 \
  -file backend/config/mqtt-broker.crt.pem
```

Without a keystore the backend logs a warning and runs without the broker.

## Protocol

Defined in `backend/.../tracking/TrackerPacket.java` (unit-tested). Username and
client id are the device code; the password is the device secret. A device can only
publish to its own uplink topics and subscribe to its own downlink topics.

| Topic | Direction | Body |
|---|---|---|
| `sentinel/trk/{code}/pos` | device → platform | `{"ts":…,"lat":…,"lng":…,"spd":…,"hdg":…,"sat":…,"hdop":…,"bat":…,"int":30}` or `{"batch":[…, "buf":1]}` |
| `sentinel/trk/{code}/sos` | device → platform | `{"ref":"a1b2c3","ts":…,"lat":…,"lng":…,"bat":…}` — repeated every 10 s until received |
| `sentinel/trk/{code}/status` | device → platform | `{"fw":"1.0.0","bat":…,"rssi":…,"int":…}`; `{"pwr":"off"}` on switch-off |
| `sentinel/trk/{code}/ack` | platform → device | `{"sos":"…","state":"RECEIVED" \| "ACKNOWLEDGED" \| "RESOLVED"}` |
| `sentinel/trk/{code}/cmd` | platform → device | `{"interval":30}` — 30 s on an active operation or open SOS, 300 s otherwise |

## What the platform does with it

- **Positions** are stored with the officer who carried the device at the time.
- **Geofence:** a tracker committed to an ACTIVE operation (operation page → *Units*)
  that moves more than 50 m outside the operation's area of interest raises one
  HIGH alert on the way out.
- **SOS** raises a CRITICAL alert to the tracker's institution, the institutions of
  its operations and of the nearest units within 3 km (named in the alert), and
  sounds the SOS alarm on the Live tracking page until a commander acknowledges.
- **Offline:** a tracker silent for three intervals without switching off is a SIEM
  event (`TRACKER_OFFLINE`; HIGH and an alert if it is on an active operation).
- **Retention:** positions are deleted after `IMS_TRACKING_RETENTION_DAYS` (365).
- Every registration, change, secret rotation, track view and SOS action is audited.

## Testing without hardware

```bash
pip install -r firmware/simulator/requirements.txt
python firmware/simulator/simulate.py --code TRK-XXXXXX --secret <secret> \
  --ca backend/config/mqtt-broker.crt.pem --route kigali --gap 3 --sos-after 12 --speedup 15
```

`--gap N` drops coverage for N fixes and sends them buffered afterwards;
`--sos-after N` presses SOS; `--route border` drives towards the Rubavu crossing.

## Building

```bash
pip install platformio
cd firmware/sentinel-tracker
pio run                 # compile
pio run -t upload       # flash over USB
pio device monitor      # serial log, 115200
```

On Windows keep PlatformIO's folder on a short path (`set PLATFORMIO_CORE_DIR=C:\pio-core\core`):
the ESP32 toolchain has header paths longer than Windows' 260-character limit.

## Known limits

- Light sleep between fixes is not enabled: the modem's URC output would be lost
  while the ESP32 sleeps. Wiring the modem's RI pin to an RTC GPIO as a wake source
  would allow it and roughly halve the average current.
- Battery percentage is a linear 3.30–4.20 V estimate; calibrate the divider per batch.
- The broker runs inside the single backend process. A second backend instance would
  need an external broker (e.g. Mosquitto) with the same ACL.
