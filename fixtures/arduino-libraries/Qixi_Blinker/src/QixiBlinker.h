#pragma once
#include <Arduino.h>
/** Turns a pin over every `every` ms. */
class QixiBlinker {
 public:
  QixiBlinker(uint8_t pin, uint16_t every);
  void begin();
  void run();
  uint16_t turned() const;
 private:
  uint8_t pin_;
  uint16_t every_;
  uint32_t last_ = 0;
};
