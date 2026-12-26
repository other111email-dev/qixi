#include "QixiCounter.h"
extern "C" uint16_t qixi_one_more(uint16_t n);
uint16_t QixiCounter::add() { return n_ = qixi_one_more(n_); }
