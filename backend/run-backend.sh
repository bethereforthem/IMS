#!/usr/bin/env bash
#
# Start (or restart) the IMS Spring Boot backend on :8080.
#
#   ./run-backend.sh            # run the existing target/*.jar
#   ./run-backend.sh --build    # mvnw package first, then run
#
# Two things this script exists to get right:
#
# 1. It runs a *copy* of the jar, never `mvnw spring-boot:run`. spring-boot:run
#    serves classes straight out of target/classes; any later build rewrites those
#    files underneath the live JVM, which then cannot load whatever it had not yet
#    touched. The symptom is every endpoint returning 401, with the real cause
#    (NoClassDefFoundError in the security filter chain, which cannot even build
#    its own error response) buried in the log. It looks exactly like an auth bug.
#
# 2. It kills only the process holding :8080 — not every java.exe. The VSCode Java
#    language server and the Gradle daemons are also java.exe on this machine, and
#    a blanket kill takes the editor's tooling down with the backend.
#
set -euo pipefail

BACKEND="$(cd "$(dirname "$0")" && pwd)"
JAR="$BACKEND/target/ims-backend-3.0.0.jar"
RUNDIR="$BACKEND/target/run"
LOG="$BACKEND/backend-out.log"
PORT=8080

if [[ "${1:-}" == "--build" ]]; then
  # Must be online: packaging binds surefire, which is not in the local repo.
  echo "==> packaging"
  (cd "$BACKEND" && ./mvnw -q package -DskipTests)
fi

[[ -f "$JAR" ]] || { echo "no jar at $JAR — run with --build" >&2; exit 1; }

# Free the port, if something holds it.
pid=$(netstat -ano | awk -v p=":$PORT" '$1=="TCP" && $2 ~ p"$" && $4=="LISTENING" {print $5; exit}')
if [[ -n "${pid:-}" ]]; then
  echo "==> stopping pid $pid on :$PORT"
  taskkill //PID "$pid" //F >/dev/null 2>&1 || true
  for _ in $(seq 20); do
    netstat -ano | grep -q ":$PORT .*LISTENING" || break
    sleep 0.5
  done
fi

# A fresh path each run, so a rebuild can never overwrite the file a live JVM is
# still paging in.
mkdir -p "$RUNDIR"
STAMP=$(date +%Y%m%d-%H%M%S)
RUNJAR="$RUNDIR/ims-$STAMP.jar"
cp "$JAR" "$RUNJAR"
ls -1t "$RUNDIR"/ims-*.jar 2>/dev/null | tail -n +4 | xargs -r rm -f   # keep last 3

# cd into backend/: spring.config.import resolves ./.env relative to the working
# directory, and .env is where IMS_DB_* and JWT_SECRET live.
cd "$BACKEND"
echo "==> starting $RUNJAR (log: $LOG)"
nohup java -jar "$RUNJAR" > "$LOG" 2>&1 &
echo "==> pid $!"

for _ in $(seq 120); do
  if grep -q "Started ImsBackendApplication" "$LOG" 2>/dev/null; then
    echo "==> up on :$PORT"; exit 0
  fi
  if grep -qE "APPLICATION FAILED TO START|Web server failed to start" "$LOG" 2>/dev/null; then
    echo "==> FAILED to start:" >&2; tail -30 "$LOG" >&2; exit 1
  fi
  sleep 1
done
echo "==> timed out waiting for startup; see $LOG" >&2
exit 1
