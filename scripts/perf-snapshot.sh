#!/usr/bin/env bash
# Captures CPU %, memory and thread counts for auralune-desktop and its WebKitGTK children.
# Memory is the median of samples taken every 2 s: Pss/Rss from smaps_rollup, GTT/VRAM from DRM
# fdinfo. GTT is system RAM used by the GPU, which Pss does not reliably include.
# Usage: scripts/perf-snapshot.sh [seconds=30] [label]
set -euo pipefail

SECONDS_WINDOW="${1:-30}"
LABEL="${2:-snapshot}"

if ! [[ "$SECONDS_WINDOW" =~ ^[0-9]+$ ]] || [[ "$SECONDS_WINDOW" -lt 1 ]]; then
  echo "Usage: $0 [seconds>=1] [label]" >&2
  exit 1
fi

CLK_TCK="$(getconf CLK_TCK)"

read_stat_fields() {
  local pid="$1"
  [[ -r "/proc/${pid}/stat" ]] || return 1
  awk '{
    sub(/^.*\) /, "");
    printf "%s %s\n", $2, ($12 + $13)
  }' "/proc/${pid}/stat" 2>/dev/null
}

is_descendant_of_any() {
  local pid="$1"
  shift
  local roots=" $* "
  local cur="$pid"
  local hops=0
  while [[ -n "$cur" && "$cur" -gt 1 && "$hops" -lt 16 ]]; do
    if [[ "$roots" == *" ${cur} "* ]]; then
      return 0
    fi
    local info
    info="$(read_stat_fields "$cur")" || return 1
    cur="${info%% *}"
    hops=$((hops + 1))
  done
  return 1
}

read_proc_name() {
  local pid="$1"
  if [[ -L "/proc/${pid}/exe" ]]; then
    local exe
    exe="$(readlink -f "/proc/${pid}/exe" 2>/dev/null || true)"
    if [[ -n "$exe" ]]; then
      basename "$exe"
      return 0
    fi
  fi
  if [[ -r "/proc/${pid}/comm" ]]; then
    tr -d '\n' < "/proc/${pid}/comm"
  else
    echo "unknown"
  fi
}

collect_pids() {
  local -a main_pids=()
  local pid
  while IFS= read -r pid; do
    [[ -n "$pid" && "$pid" != "$$" && "$pid" != "$BASHPID" ]] || continue
    local name
    name="$(read_proc_name "$pid")"
    if [[ "$name" == "auralune-desktop" || "$name" == "auralune" || "$name" == "auralune-deskto" ]]; then
      main_pids+=("$pid")
    fi
  done < <(pgrep -f 'auralune-desktop' || true)

  if [[ "${#main_pids[@]}" -eq 0 ]]; then
    return 1
  fi

  local -a all_pids=("${main_pids[@]}")
  while IFS= read -r pid; do
    [[ -n "$pid" && "$pid" != "$$" && "$pid" != "$BASHPID" ]] || continue
    local comm
    comm="$(read_proc_name "$pid")"
    if [[ "$comm" == "WebKitWebProcess" || "$comm" == "WebKitNetworkProcess" ]]; then
      if is_descendant_of_any "$pid" "${main_pids[@]}"; then
        all_pids+=("$pid")
      fi
    fi
  done < <(pgrep -f 'WebKit(Web|Network)Process' || true)

  printf '%s\n' "${all_pids[@]}"
}

mapfile -t PIDS < <(collect_pids || true)
if [[ "${#PIDS[@]}" -eq 0 ]]; then
  echo "No running auralune-desktop process found." >&2
  exit 1
fi

declare -A T0_TICKS=()
declare -A PROC_NAMES=()
for pid in "${PIDS[@]}"; do
  if info="$(read_stat_fields "$pid")"; then
    T0_TICKS["$pid"]="${info#* }"
    PROC_NAMES["$pid"]="$(read_proc_name "$pid")"
  fi
done

SAMPLES_FILE="$(mktemp)"
trap 'rm -f "$SAMPLES_FILE"' EXIT

# Appends one "sample pid pss rss gtt vram" line (KiB) per live process.
take_sample() {
  local sample="$1" pid
  local -a fdinfo=()
  for pid in "${PIDS[@]}"; do
    fdinfo+=("/proc/${pid}/fdinfo/"*)
  done

  # A GPU client shows up once per file descriptor that refers to it, so count each id once.
  local gpu
  gpu="$(grep -sH '^drm-' "${fdinfo[@]}" | awk '
    function kib(value, unit) { return unit == "MiB" ? value * 1024 : unit == "KiB" ? value : value / 1024 }
    function flush(   key) {
      key = dev "/" client
      if (client != "" && !(key in seen)) { seen[key] = 1; gtt[pid] += g; vram[pid] += v }
      client = dev = ""; g = v = 0
    }
    {
      split($0, part, ":")
      if (part[1] != file) { flush(); file = part[1]; split(file, path, "/"); pid = path[3] }
      split(substr($0, length(part[1]) + length(part[2]) + 3), field, " ")
      if (part[2] == "drm-client-id") client = field[1]
      else if (part[2] == "drm-pdev") dev = field[1]
      else if (part[2] == "drm-total-gtt") g = kib(field[1], field[2])
      else if (part[2] == "drm-total-vram") v = kib(field[1], field[2])
    }
    END { flush(); for (p in gtt) printf "%s %d %d\n", p, gtt[p], vram[p] }
  ' || true)"

  for pid in "${PIDS[@]}"; do
    [[ -r "/proc/${pid}/smaps_rollup" ]] || continue
    awk -v sample="$sample" -v pid="$pid" -v gpu="$gpu" '
      /^Pss:/ { pss = $2 }
      /^Rss:/ { rss = $2 }
      END {
        if (pss == "") exit
        count = split(gpu, lines, "\n")
        for (i = 1; i <= count; i++) {
          split(lines[i], f, " ")
          if (f[1] == pid) { gtt = f[2]; vram = f[3] }
        }
        printf "%s %s %d %d %d %d\n", sample, pid, pss, rss, gtt, vram
      }
    ' "/proc/${pid}/smaps_rollup" >> "$SAMPLES_FILE" 2>/dev/null || true
  done
}

INTERVAL=2
[[ "$SECONDS_WINDOW" -ge "$INTERVAL" ]] || INTERVAL="$SECONDS_WINDOW"
SAMPLE_COUNT=$((SECONDS_WINDOW / INTERVAL))

T0_NS="$(date +%s%N)"
for ((i = 1; i <= SAMPLE_COUNT; i++)); do
  sleep "$INTERVAL"
  take_sample "$i"
done
T1_NS="$(date +%s%N)"

ELAPSED_S="$(awk -v t0="$T0_NS" -v t1="$T1_NS" 'BEGIN { d = (t1 - t0) / 1000000000.0; if (d <= 0) d = 1; printf "%.6f", d }')"

# Median (in MB) of one column for one PID, or of the per-sample sum over all PIDs when PID is "all".
median_mb() {
  local pid="$1" column="$2"
  awk -v pid="$pid" -v col="$column" '
    pid == "all" || $2 == pid { sum[$1] += $col }
    END { for (s in sum) print sum[s] }
  ' "$SAMPLES_FILE" | sort -n | awk '
    { v[NR] = $1 }
    END {
      if (NR == 0) { print "N/A"; exit }
      mid = NR % 2 ? v[(NR + 1) / 2] : (v[NR / 2] + v[NR / 2 + 1]) / 2
      printf "%.1f", mid / 1024.0
    }
  '
}

echo "| Label | PID | Process | CPU % | Pss (MB) | Rss (MB) | GTT (MB) | VRAM (MB) | Threads |"
echo "| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |"

TOTAL_CPU=0
for pid in "${PIDS[@]}"; do
  [[ -n "${T0_TICKS[$pid]:-}" ]] || continue
  info1="$(read_stat_fields "$pid" || true)"
  if [[ -z "$info1" ]]; then
    echo "| ${LABEL} | ${pid} | ${PROC_NAMES[$pid]} | exited | - | - | - | - | - |"
    continue
  fi
  t1="${info1#* }"
  t0="${T0_TICKS[$pid]}"
  cpu_pct="$(awk -v d="$((t1 - t0))" -v hz="$CLK_TCK" -v s="$ELAPSED_S" 'BEGIN { printf "%.1f", (100.0 * d) / (hz * s) }')"
  TOTAL_CPU="$(awk -v a="$TOTAL_CPU" -v b="$cpu_pct" 'BEGIN { printf "%.1f", a + b }')"

  threads="N/A"
  if [[ -r "/proc/${pid}/status" ]]; then
    threads="$(awk '/^Threads:/ { print $2; exit }' "/proc/${pid}/status")"
  fi

  echo "| ${LABEL} | ${pid} | ${PROC_NAMES[$pid]} | ${cpu_pct} | $(median_mb "$pid" 3) | $(median_mb "$pid" 4) | $(median_mb "$pid" 5) | $(median_mb "$pid" 6) | ${threads} |"
done

echo "| ${LABEL} | - | Total | ${TOTAL_CPU} | $(median_mb all 3) | $(median_mb all 4) | $(median_mb all 5) | $(median_mb all 6) | - |"

# Pss + GTT is the system RAM the app really holds; the spread shows how much of a difference is noise.
awk '{ sum[$1] += $3 + $5 } END { for (s in sum) print sum[s] }' "$SAMPLES_FILE" | sort -n | awk -v label="$LABEL" '
  { v[NR] = $1 }
  END {
    if (NR == 0) exit
    mid = NR % 2 ? v[(NR + 1) / 2] : (v[NR / 2] + v[NR / 2 + 1]) / 2
    printf "\n%s: Pss + GTT median %.1f MB (min %.1f, max %.1f, %d samples)\n", label, mid / 1024, v[1] / 1024, v[NR] / 1024, NR
  }
'
