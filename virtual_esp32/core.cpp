/*
 * Virtual ESP32 runtime. One process = one board. The PC server talks to it over stdin/stdout:
 *
 *   server -> board   R <hex>          bytes put on the RX wire
 *                     U <baud>         bit rate used by the other end of the wire
 *                     D <cm>           distance in front of the HC-SR04 (0 = no echo)
 *                     P <trig> <echo>  wired and powered HC-SR04 ("P - -" removes it)
 *                     I <pin> <0|1>    level applied to a pin by the circuit ("-" = floating)
 *   board -> server   T <us> <hex>     bytes sent on the TX wire
 *                     G <us> <pin> <mode> <level>      GPIO change
 *                     W <us> <pin> <hz> <duty 0..1>    PWM / tone
 *                     B <us> <baud> <rx buffer>        Serial.begin()
 *                     O <us> <bytes>                   receive buffer overflow
 *                     X <us> <message>                 crash
 */
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#undef INPUT  // clashes with the Arduino constant
#else
#include <chrono>
#endif

#include "Arduino.h"

#include <atomic>
#include <csignal>
#include <deque>
#include <mutex>
#include <thread>

namespace {

/* ------------------------------ clock ------------------------------ */
double wall_us() {
#ifdef _WIN32
  static LARGE_INTEGER f, t0;
  static bool ready = [] { QueryPerformanceFrequency(&f); QueryPerformanceCounter(&t0); return true; }();
  (void)ready;
  LARGE_INTEGER t;
  QueryPerformanceCounter(&t);
  return double(t.QuadPart - t0.QuadPart) * 1e6 / double(f.QuadPart);
#else
  using namespace std::chrono;
  static const auto t0 = steady_clock::now();
  return duration<double, std::micro>(steady_clock::now() - t0).count();
#endif
}
void host_sleep(double us) {
  if (us <= 0) return;
#ifdef _WIN32
  static thread_local HANDLE timer = CreateWaitableTimerExW(nullptr, nullptr, 0x2 /* high resolution */, TIMER_ALL_ACCESS);
  LARGE_INTEGER due;
  due.QuadPart = -LONGLONG(us * 10.0);
  if (timer && SetWaitableTimer(timer, &due, 0, nullptr, nullptr, FALSE)) WaitForSingleObject(timer, INFINITE);
  else Sleep(DWORD(us / 1000.0) + 1);
#else
  std::this_thread::sleep_for(std::chrono::duration<double, std::micro>(us));
#endif
}

double now_us = 0;  // virtual time, only touched by the sketch thread
bool in_isr = false;
void reach(double t);  // moves the clock to t, running the interrupts due on the way

/* Virtual time never runs faster than real time (small jitter allowed), so the board behaves live. */
void advance(double us) {
  if (in_isr) { now_us += us; return; }
  reach(now_us + us);
  const double lead = now_us - wall_us();
  if (lead > 400) host_sleep(lead);
}
/* The PC sometimes suspends this process for tens of milliseconds, which a real chip never does.
   A short delay is jumped; a longer one is replayed at full speed, so that the sketch reads the
   received bytes as they arrive instead of finding them all at once in a full buffer. */
void catch_up() {
  const double t = wall_us();
  reach(t - now_us < 2000 ? t : t - 300000);
}

/* ------------------------------ link ------------------------------- */
std::mutex out_lock;
void emit(const char* format, ...) {
  std::lock_guard<std::mutex> g(out_lock);
  va_list a;
  va_start(a, format);
  vfprintf(stdout, format, a);
  va_end(a);
  fputc('\n', stdout);
  fflush(stdout);
}

/* ------------------------------ state ------------------------------ */
constexpr int PINS = 40;
struct Pin { uint8_t mode = 0; uint8_t level = 0; double hz = 0, duty = 0, tone_end = 0; uint8_t bits = 8; };
Pin pins[PINS];
std::atomic<int> external[PINS];
std::atomic<double> distance_cm{0};
std::atomic<int> sonar_trig{-1}, sonar_echo{-1};
double trig_rise = -1, echo_rise = -1, echo_fall = -1;
struct Isr { void (*call)() = nullptr; int mode = 0; } isr[PINS];
int echo_edges = 0;                // edges still to come on ECHO: 2 = rise and fall, 1 = fall

void reach(double t) {
  while (echo_edges > 0) {
    const double at = echo_edges == 2 ? echo_rise : echo_fall;
    if (at > t) break;
    const int edge = echo_edges-- == 2 ? RISING : FALLING, pin = sonar_echo;
    if (pin < 0 || !isr[pin].call || !(isr[pin].mode & edge)) continue;
    now_us = std::max(now_us, at);
    in_isr = true; isr[pin].call(); in_isr = false;
  }
  now_us = std::max(now_us, t);
}

struct Wire { double at; uint8_t value; };
std::mutex rx_lock;
std::deque<Wire> rx_wire;          // still travelling: each byte lands after its 10 bit times
std::deque<uint8_t> rx_buffer;     // received, waiting for Serial.read()
double wire_free = 0;
size_t rx_capacity = 256;          // default of arduino-esp32 (HardwareSerial::_rxBufferSize)
std::atomic<unsigned long> peer_baud{115200}, my_baud{0};

bool valid(int p) { return p >= 0 && p < PINS; }

void land_bytes() {
  size_t lost = 0;
  {
    std::lock_guard<std::mutex> g(rx_lock);
    while (!rx_wire.empty() && rx_wire.front().at <= now_us) {
      if (rx_buffer.size() < rx_capacity) rx_buffer.push_back(rx_wire.front().value);
      else ++lost;
      rx_wire.pop_front();
    }
  }
  if (lost) emit("O %.0f %zu", now_us, lost);
}

int hex(int c) { return c <= '9' ? c - '0' : (c | 32) - 'a' + 10; }

void listen() {
  std::string line;
  for (int c; (c = fgetc(stdin)) != EOF;) {
    if (c != '\n') { if (c != '\r') line += char(c); continue; }
    const char* p = line.c_str() + (line.size() > 1 ? 2 : 1);
    switch (line.empty() ? 0 : line[0]) {
      case 'R': {
        std::lock_guard<std::mutex> g(rx_lock);
        const unsigned long mine = my_baud, peer = peer_baud;
        if (!mine) break;  // Serial not started: nobody listens
        const double bit = 1e6 / double(peer);
        double t = std::max(wire_free, wall_us());
        for (; p[0] && p[1]; p += 2) {
          t += 10 * bit;
          uint8_t b = uint8_t(hex(p[0]) << 4 | hex(p[1]));
          // different bit rates at the two ends: the sampled bits are wrong, as on a real wire
          if (std::abs(double(mine) / double(peer) - 1.0) > 0.04) b = uint8_t(b * 167 + 91);
          rx_wire.push_back({t, b});
        }
        wire_free = t;
        break;
      }
      case 'U': peer_baud = strtoul(p, nullptr, 10); break;
      case 'D': distance_cm = atof(p); break;
      case 'P': { int t = -1, e = -1; if (sscanf(p, "%d %d", &t, &e) != 2) t = e = -1; sonar_trig = t; sonar_echo = e; break; }
      case 'I': { int n = -1; char v = '-'; if (sscanf(p, "%d %c", &n, &v) == 2 && valid(n)) external[n] = v == '-' ? -1 : v - '0'; break; }
      default: break;
    }
    line.clear();
  }
  _Exit(0);  // the server is gone
}

void report(int p) { emit("G %.0f %d %d %d", now_us, p, pins[p].mode, pins[p].level); }
void report_pwm(int p) { emit("W %.0f %d %.1f %.4f", now_us, p, pins[p].hz, pins[p].duty); }

void expire_tones() {
  for (int p = 0; p < PINS; ++p)
    if (pins[p].tone_end > 0 && now_us >= pins[p].tone_end) { pins[p].tone_end = 0; pins[p].hz = pins[p].duty = 0; report_pwm(p); }
}

[[noreturn]] void crash(int sig) {
  const char* why = sig == SIGSEGV ? "StoreProhibited" : sig == SIGFPE ? "IntegerDivideByZero" : sig == SIGILL ? "IllegalInstruction" : "abort()";
  fprintf(stdout, "\nX %.0f Guru Meditation Error: Core  1 panic'ed (%s). Exception was unhandled.\n", now_us, why);
  fflush(stdout);
  _Exit(3);
}

}  // namespace

/* ------------------------------ Arduino API ------------------------ */
void vesp_charge_cycles(uint32_t cycles) { advance(cycles / 240.0); }

unsigned long micros() { advance(0.15); return (unsigned long)(uint64_t)now_us; }
unsigned long millis() { advance(0.15); return (unsigned long)(uint64_t)(now_us / 1000.0); }
void delay(uint32_t ms) {
  const double end = now_us + ms * 1000.0;
  while (now_us < end) { advance(std::min(1000.0, end - now_us)); land_bytes(); expire_tones(); }
  catch_up();
}
void delayMicroseconds(uint32_t us) { advance(us); }
void yield() { advance(1); land_bytes(); }

void pinMode(uint8_t p, uint8_t mode) {
  if (!valid(p)) return;
  pins[p].mode = mode;
  report(p);
}
void digitalWrite(uint8_t p, uint8_t level) {
  if (!valid(p)) return;
  level = level ? 1 : 0;
  advance(0.1);
  if (int(p) == sonar_trig && pins[p].mode == OUTPUT) {
    if (level) trig_rise = now_us;
    else if (trig_rise >= 0) {
      if (now_us - trig_rise >= 9.5) {
        // 8 bursts at 40 kHz, then ECHO stays high for the time of flight (38 ms when nothing answers)
        const double cm = distance_cm;
        echo_rise = now_us + 460;
        echo_fall = echo_rise + (cm > 0 ? cm * 2.0 / 0.0343 : 38000.0);
        echo_edges = 2;
      }
      trig_rise = -1;
    }
  }
  const bool pwm = pins[p].hz > 0;
  if (pwm) { pins[p].hz = pins[p].duty = 0; report_pwm(p); }
  if (pins[p].level != level) { pins[p].level = level; if (int(p) != sonar_trig) report(p); }
}
int digitalRead(uint8_t p) {
  if (!valid(p)) return 0;
  advance(0.1);
  if (int(p) == sonar_echo) return now_us >= echo_rise && now_us < echo_fall;
  if (pins[p].mode == OUTPUT) return pins[p].level;
  const int e = external[p];
  return e >= 0 ? e : pins[p].mode == INPUT_PULLUP;
}
int analogRead(uint8_t p) { advance(12); return valid(p) && external[p] > 0 ? 4095 : 0; }

unsigned long pulseIn(uint8_t p, uint8_t level, unsigned long timeout) {
  const double start = now_us;
  if (int(p) == sonar_echo && level == HIGH && echo_rise >= now_us && echo_fall - start <= timeout) {
    const double width = echo_fall - echo_rise;
    advance(echo_fall - now_us);
    land_bytes();
    return (unsigned long)std::lround(width);
  }
  advance(timeout);
  land_bytes();
  return 0;
}

// Only the HC-SR04 echo changes an input at a precise time on this bench, so only it raises interrupts.
void attachInterrupt(uint8_t p, void (*call)(), int mode) { if (valid(p)) isr[p] = {call, mode}; }
void detachInterrupt(uint8_t p) { if (valid(p)) isr[p] = {}; }

bool ledcAttach(uint8_t p, uint32_t hz, uint8_t bits) {
  if (!valid(p) || p > 33) return false;
  pins[p].mode = OUTPUT; pins[p].bits = bits; pins[p].hz = hz; pins[p].duty = 0;
  report(p); report_pwm(p);
  return true;
}
bool ledcWrite(uint8_t p, uint32_t duty) {
  if (!valid(p) || pins[p].hz <= 0) return false;
  const double d = std::min(1.0, duty / double(1u << pins[p].bits));
  if (d != pins[p].duty) { pins[p].duty = d; report_pwm(p); }
  return true;
}
uint32_t ledcWriteTone(uint8_t p, uint32_t hz) { if (hz) tone(p, hz); else noTone(p); return hz; }
bool ledcDetach(uint8_t p) { noTone(p); return true; }
void analogWrite(uint8_t p, int duty) { if (valid(p)) { if (pins[p].hz <= 0) ledcAttach(p, 1000, 8); ledcWrite(p, duty); } }
void tone(uint8_t p, unsigned int hz, unsigned long ms) {
  if (!valid(p) || p > 33) return;
  if (pins[p].mode != OUTPUT) { pins[p].mode = OUTPUT; report(p); }
  const bool same = pins[p].hz == hz && pins[p].duty == 0.5;
  pins[p].hz = hz; pins[p].duty = hz ? 0.5 : 0; pins[p].tone_end = ms ? now_us + ms * 1000.0 : 0;
  if (!same) report_pwm(p);
}
void noTone(uint8_t p) {
  if (!valid(p) || (pins[p].hz == 0 && pins[p].tone_end == 0)) return;
  pins[p].hz = pins[p].duty = pins[p].tone_end = 0;
  report_pwm(p);
}

static uint32_t rng_state = 0x1234567;
void randomSeed(unsigned long s) { rng_state = uint32_t(s) | 1; }
long random(long hi) { rng_state ^= rng_state << 13; rng_state ^= rng_state >> 17; rng_state ^= rng_state << 5; return hi > 0 ? long(rng_state % uint32_t(hi)) : 0; }
long random(long lo, long hi) { return lo + random(hi - lo); }
long map(long v, long a, long b, long c, long d) { return b == a ? c : (v - a) * (d - c) / (b - a) + c; }

HardwareSerial Serial(0);
void HardwareSerial::begin(unsigned long baud, uint32_t, int, int) { my_baud = baud; emit("B %.0f %lu %zu", now_us, baud, rx_capacity); }
size_t HardwareSerial::setRxBufferSize(size_t n) {
  if (my_baud) return 0;  // as on the real core: must be called before begin()
  return rx_capacity = std::max<size_t>(n, 129);
}
int HardwareSerial::available() { advance(0.2); land_bytes(); std::lock_guard<std::mutex> g(rx_lock); return int(rx_buffer.size()); }
int HardwareSerial::peek() { land_bytes(); std::lock_guard<std::mutex> g(rx_lock); return rx_buffer.empty() ? -1 : rx_buffer.front(); }
int HardwareSerial::read() {
  advance(0.1); land_bytes();
  std::lock_guard<std::mutex> g(rx_lock);
  if (rx_buffer.empty()) return -1;
  const int b = rx_buffer.front(); rx_buffer.pop_front(); return b;
}
size_t HardwareSerial::read(uint8_t* out, size_t n) { size_t i = 0; for (int b; i < n && (b = read()) >= 0; ++i) out[i] = uint8_t(b); return i; }
size_t HardwareSerial::readBytes(uint8_t* out, size_t n) {
  const double end = now_us + timeout_ * 1000.0;
  size_t i = 0;
  while (i < n && now_us < end) { const int b = read(); if (b < 0) advance(100); else out[i++] = uint8_t(b); }
  return i;
}
size_t HardwareSerial::write(const uint8_t* data, size_t n) {
  if (!my_baud) return 0;
  static std::string pending;  // one message per text line keeps the traffic readable
  static const char* digits = "0123456789abcdef";
  for (size_t i = 0; i < n; ++i) {
    pending += digits[data[i] >> 4]; pending += digits[data[i] & 15];
    if (data[i] == '\n' || pending.size() >= 512) { emit("T %.0f %s", now_us, pending.c_str()); pending.clear(); }
  }
  return n;
}
size_t HardwareSerial::printf(const char* format, ...) {
  char b[512];
  va_list a; va_start(a, format); const int n = vsnprintf(b, sizeof b, format, a); va_end(a);
  return n > 0 ? write(reinterpret_cast<uint8_t*>(b), std::min<size_t>(n, sizeof b - 1)) : 0;
}

EspClass ESP;
uint32_t EspClass::getCycleCount() { return uint32_t(uint64_t(now_us * 240.0)); }
void EspClass::restart() { emit("X %.0f ESP.restart()", now_us); _Exit(4); }

int main() {
  for (int s : {SIGSEGV, SIGFPE, SIGILL, SIGABRT}) std::signal(s, crash);
  for (auto& e : external) e = -1;
  setvbuf(stdout, nullptr, _IOFBF, 1 << 16);
  wall_us();
  std::thread(listen).detach();
  setup();
  double rested = wall_us();
  for (;;) {
    loop();
    advance(1.5);
    catch_up();
    land_bytes();
    expire_tones();
    // a sketch without delay() would burn a whole PC core: rest 1 ms out of 4
    if (wall_us() - rested > 3000) { host_sleep(1000); rested = wall_us(); }
  }
}
