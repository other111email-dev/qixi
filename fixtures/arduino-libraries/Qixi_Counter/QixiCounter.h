#pragma once
#include <stdint.h>
class QixiCounter {
 public:
  uint16_t add();
  uint16_t value() const { return n_; }
 private:
  uint16_t n_ = 0;
};
