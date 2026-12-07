#!/usr/bin/env python3
"""
SENTINEL tracker simulator.

Speaks exactly what the ESP32 firmware speaks (see ../sentinel-tracker and
backend/.../tracking/TrackerPacket.java), so the platform can be exercised end to
end without hardware: positions along a route, buffered fixes after a coverage
gap, an SOS press repeated until the platform receives it, interval commands from
the platform, and a clean power-off.

    pip install -r requirements.txt
    python simulate.py --code TRK-0001 --secret <secret> --ca ../../backend/config/mqtt-broker.crt.pem

Options:
    --host / --port        broker (default localhost:8883, TLS)
    --route kigali|border  built-in route to drive (default kigali)
    --sos-after N          press SOS after N fixes
    --gap N                drop coverage for N fixes, then send them buffered
    --fixes N              stop after N fixes (default: run until Ctrl+C)
    --speedup X            run X times faster than the device interval
    --insecure             skip certificate verification (never against a real broker)
"""
import argparse
import json
import math
import signal
import ssl
import sys
import threading
import time
import uuid

import paho.mqtt.client as mqtt

# Waypoints (lat, lng). Kigali: Nyabugogo -> city centre -> Kacyiru -> Remera.
ROUTES = {
    "kigali": [(-1.9397, 30.0445), (-1.9441, 30.0619), (-1.9500, 30.0588),
               (-1.9355, 30.0817), (-1.9536, 30.1044)],
    # Rubavu town towards the Gisenyi/Goma crossing.
    "border": [(-1.6770, 29.3420), (-1.6880, 29.3300), (-1.6930, 29.2570), (-1.7000, 29.2560)],
}


def interpolate(route, steps_per_leg=20):
    for (a_lat, a_lng), (b_lat, b_lng) in zip(route, route[1:]):
        for i in range(steps_per_leg):
            t = i / steps_per_leg
            yield a_lat + (b_lat - a_lat) * t, a_lng + (b_lng - a_lng) * t
    yield route[-1]


def heading(a, b):
    lat1, lat2 = math.radians(a[0]), math.radians(b[0])
    d_lng = math.radians(b[1] - a[1])
    x = math.sin(d_lng) * math.cos(lat2)
    y = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(d_lng)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


def haversine_m(a, b):
    r = 6371000
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


class Tracker:
    def __init__(self, args):
        self.args = args
        self.code = args.code
        self.interval = 300
        self.sos_ref = None
        self.sos_received = threading.Event()
        self.battery = 100.0
        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=self.code, clean_session=True)
        self.client.username_pw_set(self.code, args.secret)
        ctx = ssl.create_default_context(cafile=args.ca) if args.ca else ssl.create_default_context()
        if args.insecure:
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
        if not args.plain:
            self.client.tls_set_context(ctx)
        self.client.on_connect = self.on_connect
        self.client.on_message = self.on_message
        self.client.on_disconnect = lambda c, u, f, rc, p=None: print(f"[{self.code}] disconnected: {rc}")

    def topic(self, kind):
        return f"sentinel/trk/{self.code}/{kind}"

    def on_connect(self, client, userdata, flags, rc, props=None):
        if rc != 0:
            print(f"[{self.code}] connect refused: {rc}")
            return
        print(f"[{self.code}] connected")
        client.subscribe(self.topic("ack"), qos=1)
        client.subscribe(self.topic("cmd"), qos=1)
        client.publish(self.topic("status"), json.dumps({"fw": "sim-1.0", "bat": round(self.battery),
                                                         "rssi": -70, "int": self.interval}), qos=1)

    def on_message(self, client, userdata, msg):
        body = json.loads(msg.payload or b"{}")
        if msg.topic.endswith("/cmd") and "interval" in body:
            self.interval = int(body["interval"])
            print(f"[{self.code}] platform set interval to {self.interval}s")
        elif msg.topic.endswith("/ack"):
            state = body.get("state")
            print(f"[{self.code}] SOS {state}")
            if state == "RECEIVED":
                self.sos_received.set()

    def press_sos(self, lat, lng):
        self.sos_ref = uuid.uuid4().hex[:12]
        self.sos_received.clear()
        packet = {"ref": self.sos_ref, "ts": int(time.time()), "lat": lat, "lng": lng, "bat": round(self.battery)}
        # Same as the firmware: repeat every 10 s until the platform has it.
        for attempt in range(30):
            print(f"[{self.code}] SOS attempt {attempt + 1}")
            self.client.publish(self.topic("sos"), json.dumps(packet), qos=1)
            if self.sos_received.wait(10 / self.args.speedup):
                return
        print(f"[{self.code}] SOS never acknowledged")

    def run(self):
        self.client.connect(self.args.host, self.args.port, keepalive=60)
        self.client.loop_start()
        time.sleep(2)
        points = list(interpolate(ROUTES[self.args.route]))
        buffered = []
        sent = 0
        prev = points[0]
        try:
            for i, p in enumerate(points):
                if self.args.fixes and sent >= self.args.fixes:
                    break
                speed = haversine_m(prev, p) / max(self.interval, 1) * 3.6
                fix = {"ts": int(time.time()), "lat": round(p[0], 6), "lng": round(p[1], 6),
                       "spd": round(speed, 1), "hdg": round(heading(prev, p)), "sat": 9, "hdop": 0.9,
                       "bat": round(self.battery), "rssi": -68, "int": self.interval}
                prev = p
                self.battery = max(1.0, self.battery - 0.15)
                in_gap = self.args.gap and 3 <= i < 3 + self.args.gap
                if in_gap:
                    buffered.append({**fix, "buf": 1})
                    print(f"[{self.code}] no coverage, buffered fix {len(buffered)}")
                else:
                    if buffered:
                        self.client.publish(self.topic("pos"), json.dumps({"batch": buffered}), qos=1)
                        print(f"[{self.code}] sent {len(buffered)} buffered fixes")
                        buffered = []
                    self.client.publish(self.topic("pos"), json.dumps(fix), qos=1)
                    print(f"[{self.code}] fix {sent + 1}: {fix['lat']}, {fix['lng']} ({fix['spd']} km/h)")
                sent += 1
                if self.args.sos_after and sent == self.args.sos_after:
                    self.press_sos(fix["lat"], fix["lng"])
                time.sleep(self.interval / self.args.speedup)
        except KeyboardInterrupt:
            pass
        finally:
            self.client.publish(self.topic("status"), json.dumps({"pwr": "off", "bat": round(self.battery)}), qos=1)
            time.sleep(1)
            self.client.loop_stop()
            self.client.disconnect()
            print(f"[{self.code}] powered off")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--code", required=True)
    ap.add_argument("--secret", required=True)
    ap.add_argument("--host", default="localhost")
    ap.add_argument("--port", type=int, default=8883)
    ap.add_argument("--ca", help="broker certificate (PEM) to trust")
    ap.add_argument("--insecure", action="store_true")
    ap.add_argument("--plain", action="store_true", help="no TLS (only with ims.tracking.mqtt.plain-port)")
    ap.add_argument("--route", choices=sorted(ROUTES), default="kigali")
    ap.add_argument("--sos-after", type=int, default=0)
    ap.add_argument("--gap", type=int, default=0)
    ap.add_argument("--fixes", type=int, default=0)
    ap.add_argument("--speedup", type=float, default=1.0)
    args = ap.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    Tracker(args).run()


if __name__ == "__main__":
    main()
