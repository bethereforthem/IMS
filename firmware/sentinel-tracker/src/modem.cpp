#include "modem.h"
#include "config.h"

// ── Low-level AT I/O ───────────────────────────────────────────────────────

bool Modem::readLine(String& line, uint32_t timeoutMs) {
  line = "";
  uint32_t start = millis();
  while (millis() - start < timeoutMs) {
    while (io_.available()) {
      char c = (char)io_.read();
      if (c == '\n') {
        line.trim();
        if (line.length() > 0) return true;
      } else if (c != '\r') {
        line += c;
        // The data prompt has no line ending.
        if (line == ">") return true;
      }
    }
    delay(2);
  }
  return false;
}

bool Modem::waitFor(const char* expect, uint32_t timeoutMs, String* response) {
  uint32_t start = millis();
  String line;
  while (millis() - start < timeoutMs) {
    if (!readLine(line, timeoutMs - (millis() - start))) break;
    if (handleUrc(line)) continue;  // incoming messages can arrive mid-command
    if (response) *response += line + "\n";
    if (line.startsWith(expect)) return true;
    if (line == "ERROR" || line.startsWith("+CME ERROR")) return false;
  }
  return false;
}

bool Modem::at(const String& cmd, const char* expect, uint32_t timeoutMs, String* response) {
  io_.print(cmd);
  io_.print("\r\n");
  return waitFor(expect, timeoutMs, response);
}

bool Modem::sendData(const String& cmd, const String& data, uint32_t timeoutMs) {
  io_.print(cmd);
  io_.print("\r\n");
  if (!waitFor(">", timeoutMs)) return false;
  io_.print(data);
  return waitFor("OK", timeoutMs);
}

// ── Power and network ──────────────────────────────────────────────────────

void Modem::powerPulse() {
  pinMode(MODEM_PWRKEY_PIN, OUTPUT);
  digitalWrite(MODEM_PWRKEY_PIN, LOW);
  delay(100);
  digitalWrite(MODEM_PWRKEY_PIN, HIGH);
  delay(600);  // SIM7600: PWRKEY pulse >= 500 ms
  digitalWrite(MODEM_PWRKEY_PIN, LOW);
}

bool Modem::begin(const char* apn) {
  io_.begin(MODEM_BAUD, SERIAL_8N1, MODEM_RX_PIN, MODEM_TX_PIN);
  if (!at("AT", "OK", 1000)) {
    powerPulse();
    // The module takes up to ~20 s to answer after power-on.
    bool up = false;
    for (int i = 0; i < 20 && !up; i++) up = at("AT", "OK", 1000);
    if (!up) return false;
  }
  at("ATE0");  // no echo: keeps response parsing simple
  for (int i = 0; i < 20; i++) {
    if (at("AT+CPIN?", "+CPIN: READY", 2000)) break;
    if (i == 19) return false;
    delay(500);
  }
  at(String("AT+CGDCONT=1,\"IP\",\"") + apn + "\"");
  return networkUp();
}

bool Modem::networkUp(int tries) {
  // Registered on LTE (CEREG) or the fallback network (CREG): home (1) or roaming (5).
  for (int i = 0; i < tries; i++) {
    String r;
    if (at("AT+CEREG?", "OK", 2000, &r) && (r.indexOf(",1") > 0 || r.indexOf(",5") > 0)) return true;
    r = "";
    if (at("AT+CREG?", "OK", 2000, &r) && (r.indexOf(",1") > 0 || r.indexOf(",5") > 0)) return true;
    if (i + 1 < tries) delay(1000);
  }
  return false;
}

int Modem::rssiDbm() {
  String r;
  if (!at("AT+CSQ", "OK", 2000, &r)) return 0;
  int i = r.indexOf("+CSQ: ");
  if (i < 0) return 0;
  int rssi = r.substring(i + 6).toInt();
  return rssi == 99 ? 0 : -113 + 2 * rssi;
}

void Modem::powerOff() {
  if (mqttUp_) {
    at("AT+CMQTTDISC=0,60", "OK", 5000);
    at("AT+CMQTTREL=0");
    at("AT+CMQTTSTOP", "OK", 5000);
  }
  mqttUp_ = false;
  at("AT+CPOF", "OK", 5000);
}

// ── MQTT over TLS ──────────────────────────────────────────────────────────

bool Modem::connectMqtt(const char* clientId, const char* user, const char* pass, const char* host, uint16_t port,
                        const char* caPem, const String subscriptions[], size_t subscriptionCount) {
  mqttUp_ = false;
  if (!certLoaded_) {
    // Store the pinned CA on the modem, then require the server to present a
    // certificate it signs (authmode 1). TLS 1.2+.
    String pem(caPem);
    pem.trim();
    if (!sendData(String("AT+CCERTDOWN=\"sentinel_ca.pem\",") + pem.length(), pem, 10000)) return false;
    certLoaded_ = true;
  }
  at("AT+CSSLCFG=\"sslversion\",0,4");
  at("AT+CSSLCFG=\"authmode\",0,1");
  at("AT+CSSLCFG=\"cacert\",0,\"sentinel_ca.pem\"");
  at("AT+CSSLCFG=\"enableSNI\",0,1");

  // Clear any half-open session from before a reconnect; errors here are expected.
  at("AT+CMQTTDISC=0,60", "OK", 3000);
  at("AT+CMQTTREL=0", "OK", 2000);
  at("AT+CMQTTSTOP", "OK", 3000);

  if (!at("AT+CMQTTSTART", "+CMQTTSTART: 0", 10000)) return false;
  if (!at(String("AT+CMQTTACCQ=0,\"") + clientId + "\",1")) return false;  // 1 = TLS
  if (!at("AT+CMQTTSSLCFG=0,0")) return false;
  String connect = String("AT+CMQTTCONNECT=0,\"tcp://") + host + ":" + port + "\"," + MQTT_KEEPALIVE_S +
                   ",1,\"" + user + "\",\"" + pass + "\"";
  if (!at(connect, "+CMQTTCONNECT: 0,0", 30000)) return false;

  for (size_t i = 0; i < subscriptionCount; i++) {
    if (!sendData(String("AT+CMQTTSUBTOPIC=0,") + subscriptions[i].length() + ",1", subscriptions[i])) return false;
  }
  if (!at("AT+CMQTTSUB=0", "+CMQTTSUB: 0,0", 15000)) return false;
  mqttUp_ = true;
  return true;
}

bool Modem::publish(const String& topic, const String& payload, uint8_t qos) {
  if (!mqttUp_) return false;
  if (!sendData(String("AT+CMQTTTOPIC=0,") + topic.length(), topic)) return false;
  if (!sendData(String("AT+CMQTTPAYLOAD=0,") + payload.length(), payload)) return false;
  if (!at(String("AT+CMQTTPUB=0,") + qos + ",60", "+CMQTTPUB: 0,0", 15000)) {
    mqttUp_ = false;  // a failed publish usually means the session is gone
    return false;
  }
  return true;
}

void Modem::poll() {
  String line;
  while (io_.available() && readLine(line, 50)) handleUrc(line);
}

bool Modem::handleUrc(const String& line) {
  if (rxExpect_ == 1) {        // the line after +CMQTTRXTOPIC is the topic
    rxTopic_ = line;
    rxExpect_ = 0;
    return true;
  }
  if (rxExpect_ == 2) {        // the line(s) after +CMQTTRXPAYLOAD are the payload
    if (line.startsWith("+CMQTTRXEND")) {
      rxExpect_ = 0;
      if (handler_) handler_(rxTopic_, rxPayload_);
    } else {
      rxPayload_ += line;
    }
    return true;
  }
  if (line.startsWith("+CMQTTRXSTART")) { rxTopic_ = ""; rxPayload_ = ""; return true; }
  if (line.startsWith("+CMQTTRXTOPIC")) { rxExpect_ = 1; return true; }
  if (line.startsWith("+CMQTTRXPAYLOAD")) { rxExpect_ = 2; return true; }
  if (line.startsWith("+CMQTTRXEND")) { if (handler_) handler_(rxTopic_, rxPayload_); return true; }
  if (line.startsWith("+CMQTTCONNLOST") || line.startsWith("+CMQTTNONET")) { mqttUp_ = false; return true; }
  return false;
}
