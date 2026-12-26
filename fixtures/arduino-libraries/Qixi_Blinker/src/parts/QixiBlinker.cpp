#include "../QixiBlinker.h"
#include <QixiCounter.h>
static QixiCounter count;
QixiBlinker::QixiBlinker(uint8_t pin, uint16_t every) : pin_(pin), every_(every) {}
void QixiBlinker::begin() { pinMode(pin_, OUTPUT); }
void QixiBlinker::run() {
  if (millis() - last_ < every_) return;
  last_ += every_;
  digitalWrite(pin_, count.add() & 1);
}
uint16_t QixiBlinker::turned() const { return count.value(); }
