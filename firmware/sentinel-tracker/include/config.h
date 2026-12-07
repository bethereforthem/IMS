// SENTINEL field tracker — hardware pins and behaviour.
// Wiring matches the proposal's block diagram (Fig. 2). Change pins here only.
#pragma once

// ── GPS module (u-blox NEO-6M), UART1 ───────────────────────────────────────
#define GPS_RX_PIN        4      // ESP32 RX  <- GPS TX
#define GPS_TX_PIN        14     // ESP32 TX  -> GPS RX (not GPIO2: a boot strapping pin)
#define GPS_BAUD          9600

// ── 4G LTE module (SIMCom SIM7600 / A7670), UART2, AT commands ─────────────
#define MODEM_RX_PIN      16     // ESP32 RX  <- modem TX
#define MODEM_TX_PIN      17     // ESP32 TX  -> modem RX
#define MODEM_PWRKEY_PIN  18     // pulse to switch the modem on/off
#define MODEM_BAUD        115200

// ── Buttons (to GND, internal pull-ups) ────────────────────────────────────
#define SOS_PIN           33     // interrupt: wakes and fires even mid-report
#define POWER_PIN         32     // hold to switch off; press to wake (deep-sleep wake source)
#define SOS_HOLD_MS       1000   // hold this long to send an SOS (0 = on press); stops pocket presses
#define POWER_HOLD_MS     3000

// ── Status LEDs ────────────────────────────────────────────────────────────
#define LED_RED_PIN       25
#define LED_YELLOW_PIN    26
#define LED_GREEN_PIN     27

// ── Battery: Li-Po through a 100k/100k divider to an ADC1 pin ───────────────
#define BATTERY_ADC_PIN   35
#define BATTERY_DIVIDER   2.0f
#define BATTERY_LOW_PCT   20

// ── Behaviour ──────────────────────────────────────────────────────────────
#define DEFAULT_INTERVAL_S   300   // standby until the platform says otherwise (30 s on operations)
#define SOS_REPEAT_MS        10000 // resend an SOS until the platform has received it
#define BUFFER_CAPACITY      480   // fixes held while out of coverage (4 h at 30 s)
#define BUFFER_BATCH         60    // buffered fixes sent per message
#define MQTT_KEEPALIVE_S     60
