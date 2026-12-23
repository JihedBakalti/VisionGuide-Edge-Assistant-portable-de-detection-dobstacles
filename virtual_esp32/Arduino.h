/*
 * Virtual ESP32 — Arduino API for the PC.
 *
 * The sketch in firmware/ is compiled unchanged, either by the real ESP32 toolchain (arduino-cli)
 * or by g++ against this header. What is modelled: a virtual clock, GPIO, LEDC/tone, the UART with
 * its real bit rate and 256-byte receive buffer, and the HC-SR04 echo timing.
 */
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#define HIGH 1
#define LOW 0
#define INPUT 0x01
#define OUTPUT 0x03
#define INPUT_PULLUP 0x05
#define INPUT_PULLDOWN 0x09
#define LED_BUILTIN 2
#define DEC 10
#define HEX 16
#define BIN 2
#define PI 3.1415926535897932384626433832795
#define SERIAL_8N1 0x800001c
#define F(x) (x)
#define PROGMEM
#define IRAM_ATTR
#define DRAM_ATTR
#define RTC_DATA_ATTR

using byte = uint8_t;
using boolean = bool;
using std::abs;
using std::max;
using std::min;
#define constrain(v, lo, hi) ((v) < (lo) ? (lo) : ((v) > (hi) ? (hi) : (v)))
#define bitRead(v, b) (((v) >> (b)) & 1)

/* The generated inference code calls this once per inference: it adds the cycles that the real
 * Xtensa binary needs (tools/measure_esp32.py) to the virtual clock, so micros() is meaningful. */
#ifndef VG_CYCLES
#define VG_CYCLES 0
#endif
void vesp_charge_cycles(uint32_t cycles);
#define VG_CHARGE() vesp_charge_cycles(VG_CYCLES)

void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t level);
int digitalRead(uint8_t pin);
int analogRead(uint8_t pin);
void analogWrite(uint8_t pin, int duty);
unsigned long millis();
unsigned long micros();
void delay(uint32_t ms);
void delayMicroseconds(uint32_t us);
void yield();
unsigned long pulseIn(uint8_t pin, uint8_t level, unsigned long timeout_us = 1000000UL);
#define RISING 0x01
#define FALLING 0x02
#define CHANGE 0x03
#define digitalPinToInterrupt(p) (p)
void attachInterrupt(uint8_t pin, void (*call)(), int mode);
void detachInterrupt(uint8_t pin);
void tone(uint8_t pin, unsigned int frequency, unsigned long duration_ms = 0);
void noTone(uint8_t pin);
bool ledcAttach(uint8_t pin, uint32_t frequency, uint8_t resolution);
bool ledcWrite(uint8_t pin, uint32_t duty);
uint32_t ledcWriteTone(uint8_t pin, uint32_t frequency);
bool ledcDetach(uint8_t pin);
long random(long hi);
long random(long lo, long hi);
void randomSeed(unsigned long seed);
long map(long v, long a, long b, long c, long d);

class String {
 public:
  String(const char* s = "") : s_(s ? s : "") {}
  String(const std::string& s) : s_(s) {}
  explicit String(char c) : s_(1, c) {}
  explicit String(int v, int base = DEC) : s_(num(v, base)) {}
  explicit String(unsigned v, int base = DEC) : s_(num(v, base)) {}
  explicit String(long v, int base = DEC) : s_(num(v, base)) {}
  explicit String(unsigned long v, int base = DEC) : s_(num(v, base)) {}
  explicit String(double v, int digits = 2) { char b[48]; snprintf(b, sizeof b, "%.*f", digits, v); s_ = b; }
  size_t length() const { return s_.size(); }
  const char* c_str() const { return s_.c_str(); }
  char charAt(size_t i) const { return i < s_.size() ? s_[i] : 0; }
  char operator[](size_t i) const { return charAt(i); }
  String& operator+=(const String& o) { s_ += o.s_; return *this; }
  String& operator+=(char c) { s_ += c; return *this; }
  friend String operator+(const String& a, const String& b) { return String(a.s_ + b.s_); }
  bool operator==(const String& o) const { return s_ == o.s_; }
  bool operator!=(const String& o) const { return s_ != o.s_; }
  bool startsWith(const String& p) const { return s_.rfind(p.s_, 0) == 0; }
  bool endsWith(const String& p) const { return s_.size() >= p.s_.size() && s_.compare(s_.size() - p.s_.size(), p.s_.size(), p.s_) == 0; }
  int indexOf(const String& p, size_t from = 0) const { auto i = s_.find(p.s_, from); return i == std::string::npos ? -1 : int(i); }
  String substring(size_t a, size_t b = std::string::npos) const { return a >= s_.size() ? String("") : String(s_.substr(a, b == std::string::npos ? b : b - a)); }
  long toInt() const { return atol(s_.c_str()); }
  float toFloat() const { return float(atof(s_.c_str())); }
  void trim() { auto a = s_.find_first_not_of(" \t\r\n"); auto b = s_.find_last_not_of(" \t\r\n"); s_ = a == std::string::npos ? "" : s_.substr(a, b - a + 1); }

 private:
  static std::string num(long long v, int base) {
    if (base == DEC) return std::to_string(v);
    unsigned long long u = v < 0 ? (unsigned long long)(uint32_t)v : v;
    std::string r;
    do { r.insert(r.begin(), "0123456789ABCDEF"[u % base]); u /= base; } while (u);
    return r;
  }
  std::string s_;
};

class HardwareSerial {
 public:
  explicit HardwareSerial(int uart) : uart_(uart) {}
  void begin(unsigned long baud, uint32_t config = SERIAL_8N1, int rx = -1, int tx = -1);
  void end() {}
  size_t setRxBufferSize(size_t size);
  size_t setTxBufferSize(size_t size) { return size; }
  int available();
  int availableForWrite() { return 128; }
  int read();
  int peek();
  size_t read(uint8_t* buffer, size_t size);
  size_t readBytes(uint8_t* buffer, size_t size);
  size_t readBytes(char* buffer, size_t size) { return readBytes(reinterpret_cast<uint8_t*>(buffer), size); }
  void setTimeout(unsigned long ms) { timeout_ = ms; }
  void flush() {}
  operator bool() const { return true; }

  size_t write(uint8_t b) { return write(&b, 1); }
  size_t write(const uint8_t* data, size_t size);
  size_t print(const char* s) { return write(reinterpret_cast<const uint8_t*>(s), strlen(s)); }
  size_t print(const String& s) { return print(s.c_str()); }
  size_t print(char c) { return write(uint8_t(c)); }
  size_t print(int v, int base = DEC) { return print(String(v, base)); }
  size_t print(unsigned v, int base = DEC) { return print(String(v, base)); }
  size_t print(long v, int base = DEC) { return print(String(v, base)); }
  size_t print(unsigned long v, int base = DEC) { return print(String(v, base)); }
  size_t print(double v, int digits = 2) { return print(String(v, digits)); }
  size_t println() { return print("\r\n"); }
  template <class T> size_t println(T v) { return print(v) + println(); }
  template <class T> size_t println(T v, int f) { return print(v, f) + println(); }
  size_t printf(const char* format, ...) __attribute__((format(printf, 2, 3)));

 private:
  int uart_;
  unsigned long timeout_ = 1000;
};
extern HardwareSerial Serial;

struct EspClass {
  uint32_t getFreeHeap() { return 303104; }
  uint32_t getCpuFreqMHz() { return 240; }
  const char* getChipModel() { return "ESP32-D0WD-V3 (virtuel)"; }
  uint32_t getFlashChipSize() { return 4u << 20; }
  uint32_t getCycleCount();
  void restart();
};
extern EspClass ESP;

void setup();
void loop();
