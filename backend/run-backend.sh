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

# cd into backend/: spring.config.import resolves ./.env relative to the working
# directory, and .env is where IMS_DB_* and JWT_SECRET live.
cd "$BACKEND"

# Fast start: run an extracted copy of the jar with a CDS (class data sharing)
# archive, both kept on the system SSD rather than the repo's drive.
#
# - One directory per jar *build* (keyed on its mtime and size), so a rebuild lands
#   in a new directory and can never overwrite files a live JVM is paging in —
#   the same guarantee the old copy-per-run gave, without copying 96 MB per start.
# - The archive is made once per build by a training start that exits as soon as
#   the context is refreshed. Every later start maps the classes from it instead of
#   loading and verifying them one by one — the bulk of startup on a slow disk.
# - Set IMS_NO_CDS=1 to fall back to the plain `java -jar` of a per-run copy.
# shellcheck disable=SC2206
JAVA_OPTS=(${IMS_JAVA_OPTS:-})
# Not under the user profile: a space in its folder name ("delta computer") makes
# CDS refuse every application class ("Unsupported location") — even through the
# 8.3 short name — which silently turns the archive into a no-op.
FAST_ROOT="${IMS_RUNTIME_DIR:-/c/ims-runtime}"
mkdir -p "$FAST_ROOT"
KEY=$(stat -c '%Y-%s' "$JAR")
FAST="$FAST_ROOT/$KEY"
APPJAR="$FAST/app/$(basename "$JAR")"
JSA="$FAST/app.jsa"
RUNJAR=""

if [[ -z "${IMS_NO_CDS:-}" ]]; then
  if [[ ! -f "$APPJAR" ]]; then
    echo "==> new build: extracting to $FAST"
    rm -rf "$FAST"; mkdir -p "$FAST"
    java -Djarmode=tools -jar "$JAR" extract --destination "$(cygpath -w "$FAST/app")" >/dev/null \
      || { echo "==> extract failed; using plain jar" >&2; rm -rf "$FAST"; }
    # keep the two most recent builds; a directory still in use simply fails to delete
    ls -1dt "$FAST_ROOT"/*/ 2>/dev/null | tail -n +3 | xargs -r rm -rf 2>/dev/null || true
  fi
  if [[ -f "$APPJAR" && ! -f "$JSA" ]]; then
    echo "==> one-time CDS training start for this build (about a minute)..."
    if java -XX:ArchiveClassesAtExit="$(cygpath -w "$JSA")" -Dspring.context.exit=onRefresh \
         -jar "$(cygpath -w "$APPJAR")" > "$BACKEND/backend-cds-training.log" 2>&1 && [[ -f "$JSA" ]]; then
      echo "==> CDS archive ready"
    else
      echo "==> CDS training failed (see backend-cds-training.log); starting without it" >&2
      rm -f "$JSA"
    fi
  fi
  if [[ -f "$APPJAR" ]]; then
    RUNJAR="$(cygpath -w "$APPJAR")"
    [[ -f "$JSA" ]] && JAVA_OPTS=("-XX:SharedArchiveFile=$(cygpath -w "$JSA")" -Xlog:cds=off -Xlog:cds+dynamic=off "${JAVA_OPTS[@]}")
  fi
fi

if [[ -z "$RUNJAR" ]]; then
  # Plain path: a fresh copy each run, so a rebuild can never overwrite the file a
  # live JVM is still paging in.
  mkdir -p "$RUNDIR"
  STAMP=$(date +%Y%m%d-%H%M%S)
  RUNJAR="$RUNDIR/ims-$STAMP.jar"
  cp "$JAR" "$RUNJAR"
  ls -1t "$RUNDIR"/ims-*.jar 2>/dev/null | tail -n +4 | xargs -r rm -f   # keep last 3
fi

echo "==> starting $RUNJAR (log: $LOG)"
nohup java "${JAVA_OPTS[@]}" -jar "$RUNJAR" > "$LOG" 2>&1 &
echo "==> pid $!"

# A cold start on a busy machine has been measured at 160 s; give it room.
for _ in $(seq 300); do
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
