// SENTINEL field tracker firmware.
//
// Loop (proposal §3.2, "Tracker firmware logic"):
//   1. wait for a GPS fix (yellow LED blinking while searching);
//   2. build a JSON packet: device, position, speed, heading, battery, time;
//   3. publish over MQTT/TLS, or keep it in the buffer when there is no network
//      and send the buffer, marked as buffered, when the network returns;
//   4. set the LEDs and wait for the next interval: 30 s on an operation, 5 min on
//      standby — the platform tells the device which (topic .../cmd);
//   5. the SOS button fires an SOS at once, from any state, and repeats it every
//      10 s until the platform confirms it was received (topic .../ack).
//
// Wire protocol: backend/src/main/java/rw/gov/ims/tracking/TrackerPacket.java.

#include <Arduino.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <TinyGPSPlus.h>
#include <esp_sleep.h>
#include <time.h>

#include "config.h"
#include "modem.h"
#include "secrets.h"

#ifndef FIRMWARE_VERSION
#define FIRMWARE_VERSION "dev"
#endif

static TinyGPSPlus gps;
static HardwareSerial gpsSerial(1);
static HardwareSerial modemSerial(2);
static Modem modem(modemSerial);
static Preferences prefs;

static const String T_POS = String("sentinel/trk/") + TRACKER_CODE + "/pos";
static const String T_SOS = String("sentinel/trk/") + TRACKER_CODE + "/sos";
static const String T_STATUS = String("sentinel/trk/") + TRACKER_CODE + "/status";
static const String DOWNLINK[] = {String("sentinel/trk/") + TRACKER_CODE + "/ack",
                                  String("sentinel/trk/") + TRACKER_CODE + "/cmd"};

static uint32_t intervalS = DEFAULT_INTERVAL_S;
static uint32_t lastReportMs = 0;
static uint32_t lastConnectAttemptMs = 0;
static uint32_t lastStatusMs = 0;
static bool modemReady = false;

// ── Fixes and the offline buffer ───────────────────────────────────────────

struct Fix {
  uint32_t ts;       // UTC epoch seconds from the GPS
  float lat, lng;
  float speedKmh, heading, hdop;
  uint8_t sats, battery;
};

static Fix ring[BUFFER_CAPACITY];
static size_t ringHead = 0, ringCount = 0;

static void bufferPush(const Fix& f) {
  ring[(ringHead + ringCount) % BUFFER_CAPACITY] = f;
  if (ringCount < BUFFER_CAPACITY) ringCount++;
  else ringHead = (ringHead + 1) % BUFFER_CAPACITY;  // full: drop the oldest
}

// ── SOS state ──────────────────────────────────────────────────────────────

enum class SosState { NONE, SENDING, RECEIVED, ACKNOWLEDGED };
static volatile uint32_t sosEdgeMs = 0;
static SosState sosState = SosState::NONE;
static String sosRef;
static uint32_t sosLastSendMs = 0;
static uint32_t sosTs = 0;

static void IRAM_ATTR onSosEdge() {
  if (sosEdgeMs == 0) sosEdgeMs = millis();
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** UTC epoch from the GPS date and time (no timezone involved). */
static uint32_t gpsEpoch() {
  if (!gps.date.isValid() || !gps.time.isValid() || gps.date.year() < 2024) return 0;
  // Days from civil (Howard Hinnant), valid for the Gregorian calendar.
  int y = gps.date.year(), m = gps.date.month(), d = gps.date.day();
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = (unsigned)(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  const long days = era * 146097L + (long)doe - 719468L;
  return (uint32_t)(days * 86400L + gps.time.hour() * 3600L + gps.time.minute() * 60L + gps.time.second());
}

/** Li-Po charge from voltage: 3.30 V empty, 4.20 V full, roughly linear between. */
static uint8_t batteryPct() {
  uint32_t mv = analogReadMilliVolts(BATTERY_ADC_PIN);
  float v = mv / 1000.0f * BATTERY_DIVIDER;
  float pct = (v - 3.30f) / (4.20f - 3.30f) * 100.0f;
  return (uint8_t)constrain((int)pct, 0, 100);
}

static bool haveFreshFix() {
  return gps.location.isValid() && gps.location.age() < 5000 && gpsEpoch() != 0;
}

static Fix currentFix() {
  Fix f{};
  f.ts = gpsEpoch();
  f.lat = gps.location.lat();
  f.lng = gps.location.lng();
  f.speedKmh = gps.speed.isValid() ? gps.speed.kmph() : 0;
  f.heading = gps.course.isValid() ? gps.course.deg() : 0;
  f.hdop = gps.hdop.isValid() ? gps.hdop.hdop() : 0;
  f.sats = gps.satellites.isValid() ? gps.satellites.value() : 0;
  f.battery = batteryPct();
  return f;
}

static void writeFix(JsonObject o, const Fix& f, bool buffered) {
  o["ts"] = f.ts;
  o["lat"] = serialized(String(f.lat, 6));
  o["lng"] = serialized(String(f.lng, 6));
  o["spd"] = serialized(String(f.speedKmh, 1));
  o["hdg"] = (int)f.heading;
  o["sat"] = f.sats;
  o["hdop"] = serialized(String(f.hdop, 1));
  o["bat"] = f.battery;
  o["int"] = intervalS;
  if (buffered) o["buf"] = 1;
}

// ── LEDs ───────────────────────────────────────────────────────────────────

static void leds(bool red, bool yellow, bool green) {
  digitalWrite(LED_RED_PIN, red);
  digitalWrite(LED_YELLOW_PIN, yellow);
  digitalWrite(LED_GREEN_PIN, green);
}

/**
 *  green          GPS fix and connected
 *  yellow blink   searching for GPS or for the network
 *  yellow steady  battery low
 *  red fast blink SOS being sent      red steady  SOS received
 *  red + green alternating            SOS acknowledged: help is coming
 *  red blink slow modem error
 */
static void updateLeds(bool modemOk) {
  bool blinkFast = (millis() / 150) % 2, blinkSlow = (millis() / 600) % 2;
  switch (sosState) {
    case SosState::SENDING: leds(blinkFast, false, false); return;
    case SosState::RECEIVED: leds(true, false, false); return;
    case SosState::ACKNOWLEDGED: leds(blinkSlow, false, !blinkSlow); return;
    default: break;
  }
  if (!modemOk) { leds(blinkSlow, false, false); return; }
  bool low = batteryPct() < BATTERY_LOW_PCT;
  bool ready = haveFreshFix() && modem.mqttConnected();
  leds(false, low ? true : (!ready && blinkSlow), ready && !low);
}

// ── Platform messages ──────────────────────────────────────────────────────

static void onPlatformMessage(const String& topic, const String& payload) {
  JsonDocument doc;
  if (deserializeJson(doc, payload)) return;
  if (topic.endsWith("/cmd") && doc["interval"].is<int>()) {
    uint32_t v = doc["interval"].as<uint32_t>();
    if (v >= 5 && v <= 3600 && v != intervalS) {
      intervalS = v;
      prefs.putUInt("interval", intervalS);
      lastReportMs = 0;  // report at the new pace straight away
    }
  } else if (topic.endsWith("/ack")) {
    String state = doc["state"] | "";
    if (state == "RECEIVED" && sosState == SosState::SENDING) sosState = SosState::RECEIVED;
    else if (state == "ACKNOWLEDGED") sosState = SosState::ACKNOWLEDGED;
    else if (state == "RESOLVED") sosState = SosState::NONE;
  }
}

static bool ensureConnected() {
  if (modem.mqttConnected()) return true;
  if (millis() - lastConnectAttemptMs < 30000 && lastConnectAttemptMs != 0) return false;
  lastConnectAttemptMs = millis();
  // One quick check: the loop must never block, or the SOS button would stall.
  if (!modem.networkUp(1)) return false;
  return modem.connectMqtt(TRACKER_CODE, TRACKER_CODE, TRACKER_SECRET, MQTT_HOST, MQTT_PORT, BROKER_CA_PEM,
                           DOWNLINK, 2);
}

static void sendStatus(bool poweringOff) {
  JsonDocument doc;
  doc["fw"] = FIRMWARE_VERSION;
  doc["bat"] = batteryPct();
  int rssi = modem.rssiDbm();
  if (rssi != 0) doc["rssi"] = rssi;
  doc["int"] = intervalS;
  if (poweringOff) doc["pwr"] = "off";
  String out;
  serializeJson(doc, out);
  modem.publish(T_STATUS, out);
}

/** Send what was stored while out of coverage, oldest first, in batches. */
static void flushBuffer() {
  while (ringCount > 0 && modem.mqttConnected()) {
    JsonDocument doc;
    JsonArray batch = doc["batch"].to<JsonArray>();
    size_t n = min((size_t)BUFFER_BATCH, ringCount);
    for (size_t i = 0; i < n; i++) writeFix(batch.add<JsonObject>(), ring[(ringHead + i) % BUFFER_CAPACITY], true);
    String out;
    serializeJson(doc, out);
    if (!modem.publish(T_POS, out)) return;
    ringHead = (ringHead + n) % BUFFER_CAPACITY;
    ringCount -= n;
  }
}

static void report() {
  if (!haveFreshFix()) return;
  Fix f = currentFix();
  if (!ensureConnected()) { bufferPush(f); return; }
  flushBuffer();
  JsonDocument doc;
  writeFix(doc.to<JsonObject>(), f, false);
  String out;
  serializeJson(doc, out);
  if (!modem.publish(T_POS, out)) bufferPush(f);
}

// ── SOS ────────────────────────────────────────────────────────────────────

static void sendSos() {
  JsonDocument doc;
  doc["ref"] = sosRef;
  doc["ts"] = sosTs;
  if (haveFreshFix()) {
    doc["lat"] = serialized(String(gps.location.lat(), 6));
    doc["lng"] = serialized(String(gps.location.lng(), 6));
  }
  doc["bat"] = batteryPct();
  String out;
  serializeJson(doc, out);
  sosLastSendMs = millis();
  if (ensureConnected()) modem.publish(T_SOS, out);
}

static void startSos() {
  char ref[13];
  snprintf(ref, sizeof ref, "%08lx%04x", (unsigned long)esp_random(), (unsigned)(esp_random() & 0xffff));
  sosRef = ref;
  sosTs = gpsEpoch();  // 0 when there is no GPS time: the platform then uses its own clock
  sosState = SosState::SENDING;
  sendSos();
}

static void checkButtons() {
  if (sosEdgeMs != 0) {
    if (digitalRead(SOS_PIN) == HIGH && millis() - sosEdgeMs < SOS_HOLD_MS) {
      sosEdgeMs = 0;  // released too soon: a knock, not an SOS
    } else if (millis() - sosEdgeMs >= SOS_HOLD_MS) {
      sosEdgeMs = 0;
      if (sosState == SosState::NONE || sosState == SosState::ACKNOWLEDGED) startSos();
    }
  }
  static uint32_t powerDownMs = 0;
  if (digitalRead(POWER_PIN) == LOW) {
    if (powerDownMs == 0) powerDownMs = millis();
    if (millis() - powerDownMs >= POWER_HOLD_MS) {
      // Clean shutdown: tell the platform, so going quiet is not reported as lost.
      leds(true, true, true);
      if (modem.mqttConnected()) sendStatus(true);
      modem.powerOff();
      leds(false, false, false);
      while (digitalRead(POWER_PIN) == LOW) delay(10);  // wait for release, or it wakes at once
      esp_sleep_enable_ext0_wakeup((gpio_num_t)POWER_PIN, 0);
      esp_deep_sleep_start();
    }
  } else {
    powerDownMs = 0;
  }
}

// ── Arduino entry points ───────────────────────────────────────────────────

void setup() {
  Serial.begin(115200);
  pinMode(LED_RED_PIN, OUTPUT);
  pinMode(LED_YELLOW_PIN, OUTPUT);
  pinMode(LED_GREEN_PIN, OUTPUT);
  pinMode(SOS_PIN, INPUT_PULLUP);
  pinMode(POWER_PIN, INPUT_PULLUP);
  analogReadResolution(12);
  leds(true, true, true);
  delay(300);
  leds(false, true, false);

  prefs.begin("sentinel", false);
  intervalS = prefs.getUInt("interval", DEFAULT_INTERVAL_S);

  gpsSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);
  attachInterrupt(digitalPinToInterrupt(SOS_PIN), onSosEdge, FALLING);

  modem.onMessage(onPlatformMessage);
  modemReady = modem.begin(MODEM_APN);
  Serial.printf("[sentinel] %s fw %s modem %s\n", TRACKER_CODE, FIRMWARE_VERSION, modemReady ? "up" : "FAILED");
  if (modemReady && ensureConnected()) sendStatus(false);
  lastStatusMs = millis();
}

void loop() {
  while (gpsSerial.available()) gps.encode(gpsSerial.read());
  modem.poll();
  checkButtons();

  if (sosState == SosState::SENDING && millis() - sosLastSendMs >= SOS_REPEAT_MS) sendSos();

  if (lastReportMs == 0 || millis() - lastReportMs >= intervalS * 1000UL) {
    lastReportMs = millis();
    report();
  }
  if (millis() - lastStatusMs >= 600000UL) {  // heartbeat: battery, signal, firmware
    lastStatusMs = millis();
    if (ensureConnected()) sendStatus(false);
  }
  if (!modem.mqttConnected()) ensureConnected();

  updateLeds(modemReady);
  // Wi-Fi and Bluetooth are never started and the CPU runs at 80 MHz. Deeper savings
  // (light sleep between fixes) need the modem's RI line wired to wake the ESP32 so
  // incoming acks are not lost: see firmware/README.md.
  delay(20);
}
