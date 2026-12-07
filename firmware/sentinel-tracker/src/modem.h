// SIMCom 4G LTE modem (SIM7600 / A7670 family) driven by AT commands over UART2.
// MQTT over TLS runs on the modem itself (AT+CMQTT*), with the broker's
// certificate uploaded to the modem and pinned (server authentication on).
#pragma once
#include <Arduino.h>
#include <functional>

class Modem {
 public:
  using MessageHandler = std::function<void(const String& topic, const String& payload)>;

  explicit Modem(HardwareSerial& serial) : io_(serial) {}

  /** Power on, wait for the SIM and the network, open the data context. */
  bool begin(const char* apn);
  /** Upload the CA, open an MQTT/TLS session, subscribe to the device's downlink topics. */
  bool connectMqtt(const char* clientId, const char* user, const char* pass, const char* host, uint16_t port,
                   const char* caPem, const String subscriptions[], size_t subscriptionCount);
  bool publish(const String& topic, const String& payload, uint8_t qos = 1);
  /** Read whatever the modem sent: incoming messages, connection loss. Call often. */
  void poll();
  bool mqttConnected() const { return mqttUp_; }
  /** Registered on the network; waits up to {@code tries} seconds. Use 1 from the main loop. */
  bool networkUp(int tries = 60);
  /** Signal strength in dBm, or 0 when unknown. */
  int rssiDbm();
  void powerOff();
  void onMessage(MessageHandler h) { handler_ = std::move(h); }

 private:
  HardwareSerial& io_;
  MessageHandler handler_;
  bool mqttUp_ = false;
  bool certLoaded_ = false;
  // Incoming-message assembly state (+CMQTTRXSTART ... +CMQTTRXEND).
  String rxTopic_, rxPayload_;
  int rxExpect_ = 0;  // 1 = next line is the topic, 2 = next line(s) are the payload

  void powerPulse();
  bool at(const String& cmd, const char* expect = "OK", uint32_t timeoutMs = 3000, String* response = nullptr);
  bool waitFor(const char* expect, uint32_t timeoutMs, String* response = nullptr);
  /** Commands that answer with a '>' prompt for raw data (topics, payloads, certificates). */
  bool sendData(const String& cmd, const String& data, uint32_t timeoutMs = 5000);
  bool readLine(String& line, uint32_t timeoutMs);
  /** True if the line was an unsolicited MQTT result and has been consumed. */
  bool handleUrc(const String& line);
};
